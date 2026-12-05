import {
  BUILT_IN_PROVIDERS,
  type ArenaContender,
  type ArenaRun,
  type CreateArenaInput
} from '@nexuscode/contracts';
import { buildAgentMcpInjection } from '@nexuscode/mcp-bridge';
import { execShellCapture } from '@nexuscode/platform';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { GitWorktreeManager } from '../git/worktree-manager.js';
import { AccountPoolManager } from '../pool/account-pool-manager.js';
import { DriverRegistry } from '../providers/driver-registry.js';
import { NexusDatabase } from '../storage/database.js';

export interface ArenaEngineConfig {
  nexusHome: string;
  mcpStdioScriptPath: string;
  getMcpHttpUrl: () => string;
  authToken?: string;
}

export class ArenaEngine extends EventEmitter {
  constructor(
    private readonly db: NexusDatabase,
    private readonly worktrees: GitWorktreeManager,
    private readonly pool: AccountPoolManager,
    private readonly drivers: DriverRegistry,
    private readonly config: ArenaEngineConfig
  ) {
    super();
  }

  private publish(run: ArenaRun): void {
    run.updatedAt = new Date().toISOString();
    this.db.saveArena(run);
    this.emit('arenaUpdated', run);
  }

  async startArena(input: CreateArenaInput): Promise<ArenaRun> {
    const project = this.db.getProject(input.projectId);
    if (!project) throw new Error(`Project not found: ${input.projectId}`);

    const arenaId = `arena_${randomUUID().slice(0, 8)}`;
    const contenders: ArenaContender[] = input.contenders.map((c, idx) => {
      const slot = this.pool.acquireSlot(c.providerId, c.slotId);
      const catalog = BUILT_IN_PROVIDERS.find((p) => p.id === c.providerId);
      const model = c.model ?? slot?.modelOverride ?? catalog?.defaultModels[0] ?? 'default';
      return {
        id: `cont_${idx + 1}_${c.providerId}`,
        providerId: c.providerId,
        slotId: slot?.id ?? 'missing-slot',
        model,
        label: c.label || `${catalog?.displayName ?? c.providerId} (${model})`,
        worktreeId: null,
        branch: null,
        status: 'pending',
        outputText: '',
        durationMs: 0,
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
        verifyExitCode: null,
        verifyOutput: null,
        diff: null,
        score: null,
        error: null
      };
    });

    const run: ArenaRun = {
      id: arenaId,
      projectId: project.id,
      title: input.title || input.prompt.slice(0, 60),
      prompt: input.prompt,
      verifyCommand: input.verifyCommand ?? null,
      status: 'running',
      contenders,
      winnerContenderId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    this.publish(run);

    void this.executeArena(run, project.repoPath);
    return run;
  }

  async executeArena(run: ArenaRun, repoPath: string): Promise<ArenaRun> {
    await Promise.all(
      run.contenders.map(async (contender) => {
        const started = Date.now();
        try {
          const slot = this.db.getSlot(contender.slotId) ?? this.pool.acquireSlot(contender.providerId);
          if (!slot) {
            throw new Error(`No healthy slot available for ${contender.providerId}`);
          }
          contender.slotId = slot.id;

          const wt = await this.worktrees.createWorktree({
            projectId: run.projectId,
            repoPath,
            label: `${run.id}-${contender.providerId}`,
            ownerType: 'arena_contender',
            ownerId: `${run.id}:${contender.id}`
          });
          contender.worktreeId = wt.id;
          contender.branch = wt.branch;
          contender.status = 'running';
          this.publish(run);

          const driver = this.drivers.resolveDriver({ providerId: contender.providerId, slot });
          const mcpInjection = await buildAgentMcpInjection({
            providerId: contender.providerId,
            runtimeDir: join(this.config.nexusHome, 'runtime', run.id, contender.id),
            mcpStdioScriptPath: this.config.mcpStdioScriptPath,
            mcpHttpUrl: this.config.getMcpHttpUrl(),
            authToken: this.config.authToken,
            projectId: run.projectId,
            taskId: `${run.id}:${contender.id}`,
            agentId: contender.label
          });

          const ctrl = new AbortController();
          const result = await driver.runTurn(
            {
              threadId: run.id,
              turnId: contender.id,
              providerId: contender.providerId,
              slot,
              model: contender.model,
              prompt: run.prompt,
              cwd: wt.path,
              permissionMode: 'full-access',
              nativeSessionId: null,
              mcpInjection,
              runtimeDir: join(this.config.nexusHome, 'runtime', run.id, contender.id),
              abortSignal: ctrl.signal
            },
            {
              onThought: () => {},
              onDelta: () => {},
              onToolCall: () => {},
              onToolResult: () => {},
              onPermissionRequest: async () => ({ decision: 'allow_once' }),
              onUsage: () => {}
            }
          );

          contender.outputText = result.finalText;
          contender.usage = result.usage;
          contender.durationMs = Date.now() - started;

          if (run.verifyCommand?.trim()) {
            contender.status = 'verifying';
            this.publish(run);
            const vRes = await execShellCapture(run.verifyCommand, { cwd: wt.path });
            contender.verifyExitCode = vRes.exitCode;
            contender.verifyOutput = [vRes.stdout, vRes.stderr].filter(Boolean).join('\n');
          }

          contender.diff = await this.worktrees.captureDiff(wt.id, wt.path, wt.branch, wt.baseRef);

          // Score calculation: 60 pts verify pass + 25 pts produced real diff + 15 pts speed
          let score = 0;
          if (contender.verifyExitCode === 0) score += 60;
          else if (contender.verifyExitCode === null) score += 30;
          if ((contender.diff?.totalFiles ?? 0) > 0) score += 25;
          score += Math.max(0, Math.round(15 - contender.durationMs / 10000));
          contender.score = score;
          contender.status = 'completed';
          this.publish(run);
        } catch (err) {
          contender.durationMs = Date.now() - started;
          contender.status = 'failed';
          contender.error = err instanceof Error ? err.message : String(err);
          contender.score = 0;
          this.publish(run);
        }
      })
    );

    const completed = run.contenders.filter((c) => c.status === 'completed');
    completed.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    run.winnerContenderId = completed[0]?.id ?? null;
    run.status = completed.length > 0 ? 'completed' : 'failed';
    this.publish(run);
    return run;
  }

  async mergeWinner(arenaId: string, contenderId?: string): Promise<ArenaRun> {
    const run = this.db.getArena(arenaId);
    if (!run) throw new Error(`Arena not found: ${arenaId}`);
    const project = this.db.getProject(run.projectId);
    if (!project) throw new Error(`Project not found: ${run.projectId}`);

    const targetId = contenderId ?? run.winnerContenderId;
    const winner = run.contenders.find((c) => c.id === targetId);
    if (!winner?.worktreeId) {
      throw new Error(`Winner contender worktree not found: ${targetId}`);
    }

    await this.worktrees.squashMergeWorktree({
      repoPath: project.repoPath,
      worktreeId: winner.worktreeId,
      commitMessage: `nexus arena(${winner.providerId}): ${run.title}`
    });

    run.winnerContenderId = winner.id;
    run.status = 'merged';
    this.publish(run);
    return run;
  }
}
