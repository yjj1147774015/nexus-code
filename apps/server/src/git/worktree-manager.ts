import type {
  Checkpoint,
  DiffHunk,
  DiffLine,
  FileDiff,
  Worktree,
  WorktreeDiffSnapshot
} from '@nexuscode/contracts';
import { normalizeGitPath, resolveRealPathNative, sanitizeSlug } from '@nexuscode/platform';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { NexusDatabase } from '../storage/database.js';

const execFileAsync = promisify(execFile);

async function runGit(
  cwd: string,
  args: string[],
  allowFail = false
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('git', args, {
      cwd,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024
    });
    return { code: 0, stdout, stderr };
  } catch (err) {
    const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    if (allowFail) {
      return { code: e.code ?? 1, stdout: e.stdout ?? '', stderr: e.stderr ?? e.message ?? '' };
    }
    throw new Error(`git ${args.join(' ')} failed in ${cwd}: ${e.stderr || e.message}`);
  }
}

export function parseUnifiedDiff(rawDiff: string): FileDiff[] {
  const files: FileDiff[] = [];
  const chunks = rawDiff.split(/^diff --git /m).slice(1);

  for (const chunk of chunks) {
    const lines = chunk.split(/\r?\n/);
    const headerLine = lines[0] ?? '';
    const pathMatch = /^a\/(.+?)\s+b\/(.+)$/.exec(headerLine);
    let oldPath: string | null = pathMatch?.[1] ?? null;
    let filePath = pathMatch?.[2] ?? 'unknown';

    let status: FileDiff['status'] = 'modified';
    let isBinary = false;
    const hunks: DiffHunk[] = [];
    let currentHunk: DiffHunk | null = null;
    let oldLineCursor = 0;
    let newLineCursor = 0;
    let additions = 0;
    let deletions = 0;

    for (let i = 1; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      if (line.startsWith('new file mode')) {
        status = 'added';
      } else if (line.startsWith('deleted file mode')) {
        status = 'deleted';
      } else if (line.startsWith('rename from ')) {
        status = 'renamed';
        oldPath = line.slice('rename from '.length);
      } else if (line.startsWith('rename to ')) {
        filePath = line.slice('rename to '.length);
      } else if (line.startsWith('Binary files ') || line.startsWith('GIT binary patch')) {
        isBinary = true;
      } else if (line.startsWith('@@')) {
        const hunkMatch = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/.exec(line);
        if (hunkMatch) {
          oldLineCursor = Number(hunkMatch[1]);
          newLineCursor = Number(hunkMatch[3]);
          currentHunk = {
            header: line,
            oldStart: oldLineCursor,
            oldLines: Number(hunkMatch[2] ?? '1'),
            newStart: newLineCursor,
            newLines: Number(hunkMatch[4] ?? '1'),
            lines: []
          };
          hunks.push(currentHunk);
        }
      } else if (currentHunk) {
        if (line.startsWith('+') && !line.startsWith('+++')) {
          additions += 1;
          const diffLine: DiffLine = {
            type: 'add',
            oldLine: null,
            newLine: newLineCursor,
            content: line.slice(1)
          };
          newLineCursor += 1;
          currentHunk.lines.push(diffLine);
        } else if (line.startsWith('-') && !line.startsWith('---')) {
          deletions += 1;
          const diffLine: DiffLine = {
            type: 'delete',
            oldLine: oldLineCursor,
            newLine: null,
            content: line.slice(1)
          };
          oldLineCursor += 1;
          currentHunk.lines.push(diffLine);
        } else if (line.startsWith(' ')) {
          const diffLine: DiffLine = {
            type: 'context',
            oldLine: oldLineCursor,
            newLine: newLineCursor,
            content: line.slice(1)
          };
          oldLineCursor += 1;
          newLineCursor += 1;
          currentHunk.lines.push(diffLine);
        }
      }
    }

    files.push({
      path: normalizeGitPath(filePath),
      oldPath: oldPath && oldPath !== filePath ? normalizeGitPath(oldPath) : null,
      status,
      additions,
      deletions,
      isBinary,
      hunks
    });
  }

  return files;
}

export class GitWorktreeManager {
  private readonly repoMergeLocks = new Map<string, Promise<void>>();

  constructor(
    private readonly db: NexusDatabase,
    private readonly nexusHome: string
  ) {}

  private async withRepoLock<T>(repoKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.repoMergeLocks.get(repoKey) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const next = prev.then(() => gate);
    this.repoMergeLocks.set(repoKey, next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.repoMergeLocks.get(repoKey) === next) {
        this.repoMergeLocks.delete(repoKey);
      }
    }
  }

  async inspectRepo(repoPath: string): Promise<{
    resolvedPath: string;
    isGitRepo: boolean;
    defaultBranch: string;
  }> {
    const resolvedPath = resolveRealPathNative(repoPath);
    const probe = await runGit(resolvedPath, ['rev-parse', '--is-inside-work-tree'], true);
    if (probe.code !== 0 || probe.stdout.trim() !== 'true') {
      return { resolvedPath, isGitRepo: false, defaultBranch: 'main' };
    }
    const branchRes = await runGit(resolvedPath, ['symbolic-ref', '--short', 'HEAD'], true);
    const defaultBranch = branchRes.code === 0 && branchRes.stdout.trim()
      ? branchRes.stdout.trim()
      : 'main';
    return { resolvedPath, isGitRepo: true, defaultBranch };
  }

  async createWorktree(input: {
    projectId: string;
    repoPath: string;
    label: string;
    ownerType: Worktree['ownerType'];
    ownerId: string;
    baseRef?: string;
  }): Promise<Worktree> {
    const repoInfo = await this.inspectRepo(input.repoPath);
    const baseRef = input.baseRef ?? repoInfo.defaultBranch;
    const wtId = `wt_${randomUUID().slice(0, 8)}`;
    const slug = `${sanitizeSlug(input.label, 28)}-${wtId.slice(-4)}`;
    const branch = `nexus/${slug}`;
    const wtRoot = join(this.nexusHome, 'worktrees', input.projectId);
    mkdirSync(wtRoot, { recursive: true });
    const wtPath = join(wtRoot, slug);

    if (!repoInfo.isGitRepo) {
      throw new Error(`Project path is not a git repository: ${repoInfo.resolvedPath}`);
    }

    // Ensure repo has at least one commit
    const headCheck = await runGit(repoInfo.resolvedPath, ['rev-parse', '--verify', 'HEAD'], true);
    if (headCheck.code !== 0) {
      throw new Error(`Git repository has no commits yet: ${repoInfo.resolvedPath}`);
    }

    await runGit(repoInfo.resolvedPath, ['worktree', 'add', '-b', branch, wtPath, baseRef]);

    const worktree: Worktree = {
      id: wtId,
      projectId: input.projectId,
      slug,
      branch,
      baseRef,
      path: resolveRealPathNative(wtPath),
      ownerType: input.ownerType,
      ownerId: input.ownerId,
      status: 'active',
      createdAt: new Date().toISOString()
    };
    this.db.insertWorktree(worktree);
    return worktree;
  }

  async captureDiff(
    worktreeId: string,
    worktreePath: string,
    branch: string,
    baseRef: string
  ): Promise<WorktreeDiffSnapshot> {
    const diffRes = await runGit(worktreePath, ['diff', '--unified=3', baseRef], true);
    const files = diffRes.code === 0 ? parseUnifiedDiff(diffRes.stdout) : [];

    // Include untracked files so newly created files appear in review & handoff
    const untrackedRes = await runGit(
      worktreePath,
      ['ls-files', '--others', '--exclude-standard'],
      true
    );
    if (untrackedRes.code === 0 && untrackedRes.stdout.trim()) {
      for (const relPath of untrackedRes.stdout.trim().split(/\r?\n/)) {
        const cleanRel = normalizeGitPath(relPath.trim());
        if (!cleanRel || files.some((f) => f.path === cleanRel)) continue;
        const abs = join(worktreePath, relPath);
        try {
          const content = readFileSync(abs, 'utf8');
          const contentLines = content.split(/\r?\n/);
          if (contentLines.length > 0 && contentLines[contentLines.length - 1] === '') {
            contentLines.pop();
          }
          const lines: DiffLine[] = contentLines.map((c, idx) => ({
            type: 'add',
            oldLine: null,
            newLine: idx + 1,
            content: c
          }));
          files.push({
            path: cleanRel,
            oldPath: null,
            status: 'untracked',
            additions: lines.length,
            deletions: 0,
            isBinary: false,
            hunks:
              lines.length > 0
                ? [
                    {
                      header: `@@ -0,0 +1,${lines.length} @@ (new file)`,
                      oldStart: 0,
                      oldLines: 0,
                      newStart: 1,
                      newLines: lines.length,
                      lines
                    }
                  ]
                : []
          });
        } catch {
          files.push({
            path: cleanRel,
            oldPath: null,
            status: 'untracked',
            additions: 0,
            deletions: 0,
            isBinary: true,
            hunks: []
          });
        }
      }
    }

    const totalAdditions = files.reduce((acc, f) => acc + f.additions, 0);
    const totalDeletions = files.reduce((acc, f) => acc + f.deletions, 0);
    return {
      worktreeId,
      branch,
      baseRef,
      totalFiles: files.length,
      totalAdditions,
      totalDeletions,
      files,
      capturedAt: new Date().toISOString()
    };
  }

  async createCheckpoint(input: {
    worktreeId: string;
    threadId?: string | null;
    turnId?: string | null;
    label: string;
  }): Promise<Checkpoint> {
    const wt = this.db.getWorktree(input.worktreeId);
    if (!wt) throw new Error(`Worktree not found: ${input.worktreeId}`);

    await runGit(wt.path, ['add', '-A']);
    const status = await runGit(wt.path, ['status', '--porcelain']);
    if (status.stdout.trim()) {
      await runGit(wt.path, [
        '-c',
        'user.name=NexusCode Bot',
        '-c',
        'user.email=nexuscode@local',
        'commit',
        '-m',
        `nexus checkpoint: ${input.label}`
      ]);
    }
    const shaRes = await runGit(wt.path, ['rev-parse', 'HEAD']);
    const cp: Checkpoint = {
      id: `cp_${randomUUID().slice(0, 8)}`,
      worktreeId: wt.id,
      threadId: input.threadId ?? null,
      turnId: input.turnId ?? null,
      commitSha: shaRes.stdout.trim(),
      label: input.label,
      createdAt: new Date().toISOString()
    };
    this.db.insertCheckpoint(cp);
    return cp;
  }

  async rollbackToCheckpoint(checkpointId: string): Promise<Checkpoint> {
    const cp = this.db.getCheckpoint(checkpointId);
    if (!cp) throw new Error(`Checkpoint not found: ${checkpointId}`);
    const wt = this.db.getWorktree(cp.worktreeId);
    if (!wt) throw new Error(`Worktree not found: ${cp.worktreeId}`);
    await runGit(wt.path, ['reset', '--hard', cp.commitSha]);
    await runGit(wt.path, ['clean', '-fd']);
    return cp;
  }

  async squashMergeWorktree(input: {
    repoPath: string;
    worktreeId: string;
    targetBranch?: string;
    commitMessage: string;
  }): Promise<{ mergedCommitSha: string; targetBranch: string }> {
    const wt = this.db.getWorktree(input.worktreeId);
    if (!wt) throw new Error(`Worktree not found: ${input.worktreeId}`);
    const resolvedRepo = resolveRealPathNative(input.repoPath);
    const targetBranch = input.targetBranch || wt.baseRef;

    // Commit any remaining dirty edits inside the isolated worktree first (parallel-safe)
    await runGit(wt.path, ['add', '-A']);
    const wtStatus = await runGit(wt.path, ['status', '--porcelain']);
    if (wtStatus.stdout.trim()) {
      await runGit(wt.path, [
        '-c',
        'user.name=NexusCode Bot',
        '-c',
        'user.email=nexuscode@local',
        'commit',
        '-m',
        `nexus worktree snapshot: ${wt.slug}`
      ]);
    }

    // Serialize checkout + squash-merge + commit on the shared main repository
    return this.withRepoLock(resolvedRepo, async () => {
      const headBranchRes = await runGit(resolvedRepo, ['symbolic-ref', '--short', 'HEAD'], true);
      if (headBranchRes.stdout.trim() !== targetBranch) {
        await runGit(resolvedRepo, ['checkout', targetBranch]);
      }

      await runGit(resolvedRepo, ['merge', '--squash', wt.branch]);
      const repoStatus = await runGit(resolvedRepo, ['status', '--porcelain']);
      if (repoStatus.stdout.trim()) {
        await runGit(resolvedRepo, [
          '-c',
          'user.name=NexusCode Bot',
          '-c',
          'user.email=nexuscode@local',
          'commit',
          '-m',
          input.commitMessage
        ]);
      }
      const shaRes = await runGit(resolvedRepo, ['rev-parse', 'HEAD']);
      this.db.updateWorktreeStatus(wt.id, 'merged');
      return { mergedCommitSha: shaRes.stdout.trim(), targetBranch };
    });
  }

  async removeWorktree(repoPath: string, worktreeId: string): Promise<void> {
    const wt = this.db.getWorktree(worktreeId);
    if (!wt) return;
    const resolvedRepo = resolveRealPathNative(repoPath);
    await runGit(resolvedRepo, ['worktree', 'remove', '--force', wt.path], true);
    if (existsSync(wt.path)) {
      rmSync(wt.path, { recursive: true, force: true });
    }
    await runGit(resolvedRepo, ['branch', '-D', wt.branch], true);
    if (wt.status === 'active') {
      this.db.updateWorktreeStatus(wt.id, 'abandoned');
    }
  }
}
