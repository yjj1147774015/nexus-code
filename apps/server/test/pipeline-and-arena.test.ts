import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { GitWorktreeManager } from '../src/git/worktree-manager.js';
import { ArenaEngine } from '../src/orchestrator/arena-engine.js';
import { PipelineEngine } from '../src/orchestrator/pipeline-engine.js';
import { AccountPoolManager } from '../src/pool/account-pool-manager.js';
import { DriverRegistry } from '../src/providers/driver-registry.js';
import { NexusDatabase } from '../src/storage/database.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FAKE_ACP = join(ROOT, 'tests', 'fixtures', 'fake-acp-agent.mjs');
const MCP_STDIO = join(ROOT, 'packages', 'mcp-bridge', 'dist', 'mcp-stdio-server.js');
const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    try {
      cleanups.pop()!();
    } catch {
      // ignore
    }
  }
});

function setupRepo(prefix: string) {
  const root = mkdtempSync(join(tmpdir(), prefix));
  const repoPath = join(root, 'repo');
  const nexusHome = join(root, 'nexus-home');
  execFileSync('git', ['init', '-b', 'main', repoPath], { windowsHide: true });
  execFileSync('git', ['-C', repoPath, 'config', 'user.name', 'Test User'], { windowsHide: true });
  execFileSync('git', ['-C', repoPath, 'config', 'user.email', 'test@example.com'], { windowsHide: true });
  writeFileSync(join(repoPath, 'base.txt'), 'base\n', 'utf8');
  execFileSync('git', ['-C', repoPath, 'add', '.'], { windowsHide: true });
  execFileSync('git', ['-C', repoPath, 'commit', '-m', 'init'], { windowsHide: true });

  const db = new NexusDatabase(join(nexusHome, 'test.sqlite'));
  cleanups.push(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { root, repoPath, nexusHome, db };
}

describe('PipelineEngine & ArenaEngine', () => {
  it('runs Planner -> Parallel Worktree Workers -> Cross-Reviewer -> Auto Squash Merge', async () => {
    const { root, repoPath, nexusHome, db } = setupRepo('nexus-pipe-');
    const pool = new AccountPoolManager(db);
    const worktrees = new GitWorktreeManager(db, nexusHome);
    const drivers = new DriverRegistry();

    const stateFile = join(root, 'review-state.txt');
    const plannerSlot = db.createSlot({
      providerId: 'qwen-code',
      label: 'Planner Qwen',
      customCommand: FAKE_ACP,
      envOverrides: { FAKE_AGENT_MODE: 'planner', FAKE_AGENT_LABEL: 'qwen-planner' }
    });
    const dshSlot = db.createSlot({
      providerId: 'dsh',
      label: 'Worker DSH',
      customCommand: FAKE_ACP,
      envOverrides: { FAKE_AGENT_MODE: 'normal', FAKE_AGENT_LABEL: 'dsh-worker' }
    });
    const kimiSlot = db.createSlot({
      providerId: 'kimi',
      label: 'Worker Kimi',
      customCommand: FAKE_ACP,
      envOverrides: { FAKE_AGENT_MODE: 'normal', FAKE_AGENT_LABEL: 'kimi-worker' }
    });
    const reviewerSlot = db.createSlot({
      providerId: 'codebuddy',
      label: 'Reviewer CodeBuddy',
      customCommand: FAKE_ACP,
      envOverrides: {
        FAKE_AGENT_MODE: 'reviewer_reject_once',
        FAKE_AGENT_LABEL: 'codebuddy-reviewer',
        FAKE_AGENT_STATE_FILE: stateFile
      }
    });

    const project = db.upsertProject({
      name: 'pipe-repo',
      repoPath,
      defaultBranch: 'main',
      isGitRepo: true
    });

    const engine = new PipelineEngine(db, worktrees, pool, drivers, {
      nexusHome,
      mcpStdioScriptPath: MCP_STDIO,
      getMcpHttpUrl: () => 'http://127.0.0.1:4399/api/mcp'
    });

    const initialRun = {
      id: 'pipe_test_1',
      projectId: project.id,
      title: 'Parallel Build',
      goal: 'Build module A and module B',
      targetBranch: 'main',
      plannerProviderId: 'qwen-code' as const,
      reviewerProviderId: 'codebuddy' as const,
      autoMerge: true,
      maxRetries: 2,
      status: 'planning' as const,
      plannerSummary: null,
      tasks: [],
      error: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const finished = await engine.executePipeline(initialRun, repoPath, {
      projectId: project.id,
      title: 'Parallel Build',
      goal: 'Build module A and module B',
      plannerProviderId: 'qwen-code',
      plannerSlotId: plannerSlot.id,
      reviewerProviderId: 'codebuddy',
      reviewerSlotId: reviewerSlot.id,
      autoMerge: true,
      maxRetries: 2
    });

    expect(finished.status).toBe('completed');
    expect(finished.tasks.length).toBe(2);
    expect(finished.tasks.every((t) => t.status === 'merged')).toBe(true);
    expect(dshSlot.id).toBeTruthy();
    expect(kimiSlot.id).toBeTruthy();
    expect(existsSync(join(repoPath, 'moduleA.txt'))).toBe(true);
    expect(existsSync(join(repoPath, 'moduleB.txt'))).toBe(true);
    expect(readFileSync(join(repoPath, 'moduleA.txt'), 'utf8')).toContain('alpha-ready');
  });

  it('runs 3-way Best-of-N Arena worktree race, verifies commands, scores, and merges winner', async () => {
    const { repoPath, nexusHome, db } = setupRepo('nexus-arena-');
    const pool = new AccountPoolManager(db);
    const worktrees = new GitWorktreeManager(db, nexusHome);
    const drivers = new DriverRegistry();

    const s1 = db.createSlot({
      providerId: 'dsh',
      label: 'DSH Arena',
      customCommand: FAKE_ACP,
      envOverrides: { FAKE_AGENT_MODE: 'normal', FAKE_AGENT_LABEL: 'dsh' }
    });
    const s2 = db.createSlot({
      providerId: 'kimi',
      label: 'Kimi Arena',
      customCommand: FAKE_ACP,
      envOverrides: { FAKE_AGENT_MODE: 'normal', FAKE_AGENT_LABEL: 'kimi' }
    });
    const s3 = db.createSlot({
      providerId: 'qwen-code',
      label: 'Qwen Arena',
      customCommand: FAKE_ACP,
      envOverrides: { FAKE_AGENT_MODE: 'normal', FAKE_AGENT_LABEL: 'qwen' }
    });

    const project = db.upsertProject({
      name: 'arena-repo',
      repoPath,
      defaultBranch: 'main',
      isGitRepo: true
    });

    const arenaEngine = new ArenaEngine(db, worktrees, pool, drivers, {
      nexusHome,
      mcpStdioScriptPath: MCP_STDIO,
      getMcpHttpUrl: () => 'http://127.0.0.1:4399/api/mcp'
    });

    const initial = await arenaEngine.startArena({
      projectId: project.id,
      title: 'Race hello',
      prompt: 'WRITE_FILE:winner.txt=arena-champion',
      verifyCommand: 'node -e "const fs=require(\'fs\'); process.exit(fs.existsSync(\'winner.txt\')?0:1)"',
      contenders: [
        { providerId: 'dsh', slotId: s1.id },
        { providerId: 'kimi', slotId: s2.id },
        { providerId: 'qwen-code', slotId: s3.id }
      ]
    });

    // Wait for background race completion
    let latest = db.getArena(initial.id)!;
    const deadline = Date.now() + 15000;
    while (latest.status === 'running' && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
      latest = db.getArena(initial.id)!;
    }

    expect(latest.status).toBe('completed');
    expect(latest.winnerContenderId).toBeTruthy();
    expect(latest.contenders.every((c) => c.verifyExitCode === 0)).toBe(true);

    const merged = await arenaEngine.mergeWinner(latest.id);
    expect(merged.status).toBe('merged');
    expect(readFileSync(join(repoPath, 'winner.txt'), 'utf8')).toContain('arena-champion');
  });
});
