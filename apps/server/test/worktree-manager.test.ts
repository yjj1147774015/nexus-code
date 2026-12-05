import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GitWorktreeManager } from '../src/git/worktree-manager.js';
import { NexusDatabase } from '../src/storage/database.js';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) {
    try {
      cleanups.pop()!();
    } catch {
      // ignore cleanup race
    }
  }
});

function createTempGitRepo(): { repoPath: string; nexusHome: string; db: NexusDatabase } {
  const root = mkdtempSync(join(tmpdir(), 'nexus-wt-test-'));
  const repoPath = join(root, 'repo');
  const nexusHome = join(root, 'nexus-home');
  execFileSync('git', ['init', '-b', 'main', repoPath], { windowsHide: true });
  execFileSync('git', ['-C', repoPath, 'config', 'user.name', 'Test User'], { windowsHide: true });
  execFileSync('git', ['-C', repoPath, 'config', 'user.email', 'test@example.com'], { windowsHide: true });
  writeFileSync(join(repoPath, 'README.md'), '# Initial Repo\nline 2\n', 'utf8');
  execFileSync('git', ['-C', repoPath, 'add', '.'], { windowsHide: true });
  execFileSync('git', ['-C', repoPath, 'commit', '-m', 'init'], { windowsHide: true });

  const db = new NexusDatabase(join(nexusHome, 'test.sqlite'));
  cleanups.push(() => {
    db.close();
    rmSync(root, { recursive: true, force: true });
  });
  return { repoPath, nexusHome, db };
}

describe('GitWorktreeManager', () => {
  it('isolates parallel worktrees, parses diffs + untracked files, checkpoints/rollbacks, and squash-merges', async () => {
    const { repoPath, nexusHome, db } = createTempGitRepo();
    const mgr = new GitWorktreeManager(db, nexusHome);

    const project = db.upsertProject({
      name: 'test-repo',
      repoPath,
      defaultBranch: 'main',
      isGitRepo: true
    });

    const wt1 = await mgr.createWorktree({
      projectId: project.id,
      repoPath,
      label: 'codex-feature',
      ownerType: 'thread',
      ownerId: 'thr_1'
    });
    const wt2 = await mgr.createWorktree({
      projectId: project.id,
      repoPath,
      label: 'dsh-feature',
      ownerType: 'thread',
      ownerId: 'thr_2'
    });

    expect(wt1.path).not.toBe(wt2.path);
    expect(wt1.branch).toContain('nexus/');

    // Modify existing file + add untracked file in wt1
    writeFileSync(join(wt1.path, 'README.md'), '# Initial Repo\nline 2 updated by codex\n', 'utf8');
    writeFileSync(join(wt1.path, 'feature.ts'), 'export const hello = "nexus";\n', 'utf8');

    const diff1 = await mgr.captureDiff(wt1.id, wt1.path, wt1.branch, wt1.baseRef);
    expect(diff1.totalFiles).toBe(2);
    expect(diff1.files.some((f) => f.path === 'README.md' && f.additions === 1)).toBe(true);
    expect(diff1.files.some((f) => f.path === 'feature.ts' && f.status === 'untracked')).toBe(true);

    // Checkpoint 1
    const cp1 = await mgr.createCheckpoint({ worktreeId: wt1.id, label: 'cp1' });

    // Break file and rollback to checkpoint 1
    writeFileSync(join(wt1.path, 'feature.ts'), 'BROKEN', 'utf8');
    await mgr.rollbackToCheckpoint(cp1.id);
    expect(readFileSync(join(wt1.path, 'feature.ts'), 'utf8')).toContain('export const hello');

    // Squash merge wt1 back into main
    const merged = await mgr.squashMergeWorktree({
      repoPath,
      worktreeId: wt1.id,
      commitMessage: 'feat: merge codex worktree'
    });
    expect(merged.targetBranch).toBe('main');
    expect(readFileSync(join(repoPath, 'feature.ts'), 'utf8')).toContain('export const hello');
  });
});
