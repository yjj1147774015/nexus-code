import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { GitWorktreeManager } from '../src/git/worktree-manager.js';
import { ThreadService } from '../src/orchestrator/thread-service.js';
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

describe('429 Failover & Mid-Thread Context Handoff', () => {
  it('automatically fails over on 429 rate limit to backup slot/provider and preserves context', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nexus-failover-'));
    const repoPath = join(root, 'repo');
    const nexusHome = join(root, 'nexus-home');
    execFileSync('git', ['init', '-b', 'main', repoPath], { windowsHide: true });
    execFileSync('git', ['-C', repoPath, 'config', 'user.name', 'Test User'], { windowsHide: true });
    execFileSync('git', ['-C', repoPath, 'config', 'user.email', 'test@example.com'], { windowsHide: true });
    writeFileSync(join(repoPath, 'index.ts'), 'export const v = 1;\n', 'utf8');
    execFileSync('git', ['-C', repoPath, 'add', '.'], { windowsHide: true });
    execFileSync('git', ['-C', repoPath, 'commit', '-m', 'init'], { windowsHide: true });

    const db = new NexusDatabase(join(nexusHome, 'test.sqlite'));
    cleanups.push(() => {
      db.close();
      rmSync(root, { recursive: true, force: true });
    });

    const pool = new AccountPoolManager(db);
    const slot1 = db.createSlot({
      providerId: 'dsh',
      label: 'DSH Primary (429)',
      priority: 10,
      customCommand: FAKE_ACP,
      envOverrides: { FAKE_AGENT_MODE: 'rate_limit_429', FAKE_AGENT_LABEL: 'dsh-429' }
    });
    const slot2 = db.createSlot({
      providerId: 'kimi',
      label: 'Kimi Backup',
      priority: 20,
      customCommand: FAKE_ACP,
      envOverrides: { FAKE_AGENT_MODE: 'normal', FAKE_AGENT_LABEL: 'kimi-backup' }
    });
    db.saveFailoverPolicy({
      autoFailoverOn429: true,
      defaultCooldownSeconds: 300,
      fallbackChains: { dsh: ['kimi'] }
    });

    const worktrees = new GitWorktreeManager(db, nexusHome);
    const drivers = new DriverRegistry();
    const threadService = new ThreadService(db, worktrees, pool, drivers, {
      nexusHome,
      mcpStdioScriptPath: MCP_STDIO,
      getMcpHttpUrl: () => 'http://127.0.0.1:4399/api/mcp'
    });

    const project = db.upsertProject({
      name: 'failover-repo',
      repoPath,
      defaultBranch: 'main',
      isGitRepo: true
    });

    const thread = await threadService.createThread({
      projectId: project.id,
      title: 'Implement auth handler',
      providerId: 'dsh',
      slotId: slot1.id,
      permissionMode: 'full-access'
    });

    const turn = await threadService.sendTurn({
      threadId: thread.id,
      prompt: 'WRITE_FILE:auth.ts=export const ok = true;'
    });

    expect(turn.status).toBe('completed');
    expect(turn.providerId).toBe('kimi');
    expect(turn.slotId).toBe(slot2.id);
    expect(turn.assistantText).toContain('[kimi-backup]');

    const updatedSlot1 = db.getSlot(slot1.id)!;
    expect(updatedSlot1.health).toBe('cooldown');
    expect(updatedSlot1.cooldownUntil).not.toBeNull();

    const events = db.listEvents(thread.id);
    expect(events.some((e) => e.type === 'agent.failover')).toBe(true);
  });
});
