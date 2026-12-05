import {
  BUILT_IN_PROVIDERS,
  type PipelineDefinition,
  type PipelineRun,
  type PipelineTaskNode,
  type ProviderId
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

export interface PipelineEngineConfig {
  nexusHome: string;
  mcpStdioScriptPath: string;
  getMcpHttpUrl: () => string;
  authToken?: string;
}

function extractJsonArray(text: string): unknown[] | null {
  const fenced = /```json\s*([\s\S]*?)```/i.exec(text);
  const candidate = fenced?.[1]?.trim() ?? text.trim();
  const start = candidate.indexOf('[');
  const end = candidate.lastIndexOf(']');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseReviewVerdict(text: string): { approved: boolean; notes: string } {
  const fenced = /```json\s*([\s\S]*?)```/i.exec(text);
  const raw = fenced?.[1]?.trim() ?? text.trim();
  const objStart = raw.indexOf('{');
  const objEnd = raw.lastIndexOf('}');
  if (objStart !== -1 && objEnd > objStart) {
    try {
      const parsed = JSON.parse(raw.slice(objStart, objEnd + 1)) as {
        verdict?: string;
        approved?: boolean;
        notes?: string;
      };
      const verdict = String(parsed.verdict ?? '').toLowerCase();
      const approved =
        typeof parsed.approved === 'boolean'
          ? parsed.approved
          : verdict === 'approved' || verdict === 'pass';
      return { approved, notes: parsed.notes || text };
    } catch {
      // fall through
    }
  }
  const upper = text.toUpperCase();
  const approved = upper.includes('APPROVED') && !upper.includes('CHANGES_REQUESTED');
  return { approved, notes: text };
}

export class PipelineEngine extends EventEmitter {
  constructor(
    private readonly db: NexusDatabase,
    private readonly worktrees: GitWorktreeManager,
    private readonly pool: AccountPoolManager,
    private readonly drivers: DriverRegistry,
    private readonly config: PipelineEngineConfig
  ) {
    super();
  }

  private publish(run: PipelineRun): void {
    run.updatedAt = new Date().toISOString();
    this.db.savePipeline(run);
    this.emit('pipelineUpdated', run);
  }

  private async invokeSingleAgent(input: {
    projectId: string;
    taskId: string;
    providerId: ProviderId;
    slotId?: string | null;
    model?: string | null;
    cwd: string;
    prompt: string;
  }): Promise<{ text: string; slotLabel: string }> {
    const slot = this.pool.acquireSlot(input.providerId, input.slotId);
    if (!slot) {
      throw new Error(`No healthy slot available for ${input.providerId}`);
    }
    const catalog = BUILT_IN_PROVIDERS.find((p) => p.id === input.providerId);
    const model = input.model ?? slot.modelOverride ?? catalog?.defaultModels[0] ?? 'default';
    const driver = this.drivers.resolveDriver({ providerId: input.providerId, slot });

    const mcpInjection = await buildAgentMcpInjection({
      providerId: input.providerId,
      runtimeDir: join(this.config.nexusHome, 'runtime', input.taskId),
      mcpStdioScriptPath: this.config.mcpStdioScriptPath,
      mcpHttpUrl: this.config.getMcpHttpUrl(),
      authToken: this.config.authToken,
      projectId: input.projectId,
      taskId: input.taskId,
      agentId: `${input.providerId}:${slot.label}`
    });

    const ctrl = new AbortController();
    const result = await driver.runTurn(
      {
        threadId: input.taskId,
        turnId: `pturn_${randomUUID().slice(0, 8)}`,
        providerId: input.providerId,
        slot,
        model,
        prompt: input.prompt,
        cwd: input.cwd,
        permissionMode: 'full-access',
        nativeSessionId: null,
        mcpInjection,
        runtimeDir: join(this.config.nexusHome, 'runtime', input.taskId),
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

    this.pool.incrementSlotUsage(slot.id, result.usage.inputTokens + result.usage.outputTokens);
    return { text: result.finalText, slotLabel: slot.label };
  }

  async startPipeline(def: PipelineDefinition): Promise<PipelineRun> {
    const project = this.db.getProject(def.projectId);
    if (!project) throw new Error(`Project not found: ${def.projectId}`);

    const repoInfo = await this.worktrees.inspectRepo(project.repoPath);
    const targetBranch = def.targetBranch ?? repoInfo.defaultBranch;

    const run: PipelineRun = {
      id: `pipe_${randomUUID().slice(0, 8)}`,
      projectId: project.id,
      title: def.title,
      goal: def.goal,
      targetBranch,
      plannerProviderId: def.plannerProviderId,
      reviewerProviderId: def.reviewerProviderId,
      autoMerge: def.autoMerge,
      maxRetries: def.maxRetries,
      status: def.tasks && def.tasks.length > 0 ? 'running' : 'planning',
      plannerSummary: null,
      tasks: def.tasks ?? [],
      error: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    this.publish(run);

    void this.executePipeline(run, project.repoPath, def).catch((err) => {
      run.status = 'failed';
      run.error = err instanceof Error ? err.message : String(err);
      this.publish(run);
    });

    return run;
  }

  async executePipeline(
    run: PipelineRun,
    repoPath: string,
    def: PipelineDefinition
  ): Promise<PipelineRun> {
    try {
      // Stage 1: Planner decomposition (if tasks not explicitly provided)
      if (run.tasks.length === 0) {
        const planPrompt = [
          `You are the Lead Architect Planner for repository "${repoPath}".`,
          `Goal: ${run.goal}`,
          'Decompose this goal into a JSON array of parallelizable subtasks.',
          'Output ONLY a JSON array inside ```json ... ``` where each item has:',
          '{"id":"t1","title":"...","description":"...","providerId":"codex|claude|dsh|kimi|qwen-code","targetFiles":["..."],"verifyCommand":"...","dependsOn":[]}'
        ].join('\n');

        const planRes = await this.invokeSingleAgent({
          projectId: run.projectId,
          taskId: `${run.id}-planner`,
          providerId: def.plannerProviderId,
          slotId: def.plannerSlotId,
          model: def.plannerModel,
          cwd: repoPath,
          prompt: planPrompt
        });

        run.plannerSummary = planRes.text;
        const parsedArr = extractJsonArray(planRes.text);
        if (!parsedArr || parsedArr.length === 0) {
          throw new Error(`Planner did not return a valid JSON task array: ${planRes.text.slice(0, 300)}`);
        }

        run.tasks = parsedArr.map((raw, idx) => {
          const item = raw as Record<string, unknown>;
          return {
            id: String(item.id || `task_${idx + 1}`),
            title: String(item.title || `Subtask ${idx + 1}`),
            description: String(item.description || run.goal),
            providerId: (item.providerId ? String(item.providerId) : 'dsh') as ProviderId,
            slotId: item.slotId ? String(item.slotId) : null,
            model: item.model ? String(item.model) : null,
            targetFiles: Array.isArray(item.targetFiles) ? item.targetFiles.map(String) : [],
            verifyCommand: item.verifyCommand ? String(item.verifyCommand) : null,
            dependsOn: Array.isArray(item.dependsOn) ? item.dependsOn.map(String) : [],
            status: 'pending',
            worktreeId: null,
            branch: null,
            outputSummary: null,
            verifyExitCode: null,
            verifyOutput: null,
            reviewStatus: 'pending',
            reviewNotes: null,
            retryCount: 0
          };
        });
      }

      run.status = 'running';
      this.publish(run);

      // Stage 2 & 3: Topological Wave Execution + Cross-Review + Squash Merge
      const completedStates = new Set(['approved', 'merged']);
      const failedStates = new Set(['failed']);

      while (true) {
        const remaining = run.tasks.filter(
          (t) => !completedStates.has(t.status) && !failedStates.has(t.status)
        );
        if (remaining.length === 0) break;

        const readyBatch = remaining.filter((t) =>
          t.dependsOn.every((depId) => {
            const dep = run.tasks.find((x) => x.id === depId);
            return dep && completedStates.has(dep.status);
          })
        );

        if (readyBatch.length === 0) {
          throw new Error('Pipeline deadlock: remaining tasks depend on failed or cyclic tasks.');
        }

        await Promise.all(
          readyBatch.map((task) => this.runTaskWithReview(run, task, repoPath, def))
        );
      }

      const anyFailed = run.tasks.some((t) => t.status === 'failed');
      run.status = anyFailed ? 'failed' : 'completed';
      this.publish(run);
      return run;
    } catch (err) {
      run.status = 'failed';
      run.error = err instanceof Error ? err.message : String(err);
      this.publish(run);
      throw err;
    }
  }

  private async runTaskWithReview(
    run: PipelineRun,
    task: PipelineTaskNode,
    repoPath: string,
    def: PipelineDefinition
  ): Promise<void> {
    // Acquire Blackboard advisory file locks
    for (const fp of task.targetFiles) {
      this.db.acquireLock(run.projectId, fp, task.id, task.providerId);
    }

    try {
      const wt = await this.worktrees.createWorktree({
        projectId: run.projectId,
        repoPath,
        label: `${run.title}-${task.id}`,
        ownerType: 'pipeline_task',
        ownerId: `${run.id}:${task.id}`,
        baseRef: run.targetBranch
      });
      task.worktreeId = wt.id;
      task.branch = wt.branch;

      while (true) {
        task.status = 'running';
        this.publish(run);

        const reviewFeedback =
          task.retryCount > 0 && task.reviewNotes
            ? `\n\n=== PREVIOUS REVIEWER FEEDBACK (PLEASE FIX) ===\n${task.reviewNotes}`
            : '';

        const workerPrompt = [
          `Pipeline Goal: ${run.goal}`,
          `Assigned Task [${task.id}]: ${task.title}`,
          `Details: ${task.description}`,
          task.targetFiles.length > 0 ? `Target Files: ${task.targetFiles.join(', ')}` : '',
          reviewFeedback
        ]
          .filter(Boolean)
          .join('\n');

        const workerOut = await this.invokeSingleAgent({
          projectId: run.projectId,
          taskId: `${run.id}-${task.id}`,
          providerId: task.providerId,
          slotId: task.slotId,
          model: task.model,
          cwd: wt.path,
          prompt: workerPrompt
        });
        task.outputSummary = workerOut.text;

        if (task.verifyCommand?.trim()) {
          task.status = 'verifying';
          this.publish(run);
          const verifyRes = await execShellCapture(task.verifyCommand, { cwd: wt.path });
          task.verifyExitCode = verifyRes.exitCode;
          task.verifyOutput = [verifyRes.stdout, verifyRes.stderr].filter(Boolean).join('\n');
        }

        const diff = await this.worktrees.captureDiff(wt.id, wt.path, wt.branch, wt.baseRef);
        task.status = 'reviewing';
        this.publish(run);

        const diffText = diff.files
          .map(
            (f) =>
              `File ${f.path} (${f.status}, +${f.additions}/-${f.deletions}):\n` +
              f.hunks
                .map((h) => h.lines.map((l) => `${l.type === 'add' ? '+' : l.type === 'delete' ? '-' : ' '}${l.content}`).join('\n'))
                .join('\n')
          )
          .join('\n\n')
          .slice(0, 6000);

        const reviewPrompt = [
          `You are the Cross-Agent Code Reviewer (${run.reviewerProviderId}).`,
          `Task: ${task.title} — ${task.description}`,
          `Worker Provider: ${task.providerId}`,
          task.verifyCommand ? `Verification Command: ${task.verifyCommand} (exit=${task.verifyExitCode})\nOutput:\n${task.verifyOutput}` : '',
          `Diff:\n${diffText || '(no file changes)'}`,
          'Respond with JSON inside ```json ... ```: {"verdict":"approved"|"changes_requested","notes":"..."}'
        ]
          .filter(Boolean)
          .join('\n\n');

        const revRes = await this.invokeSingleAgent({
          projectId: run.projectId,
          taskId: `${run.id}-${task.id}-review`,
          providerId: def.reviewerProviderId,
          slotId: def.reviewerSlotId,
          model: def.reviewerModel,
          cwd: wt.path,
          prompt: reviewPrompt
        });

        const parsed = parseReviewVerdict(revRes.text);
        task.reviewNotes = parsed.notes;

        if (parsed.approved) {
          task.reviewStatus = 'approved';
          if (run.autoMerge) {
            await this.worktrees.squashMergeWorktree({
              repoPath,
              worktreeId: wt.id,
              targetBranch: run.targetBranch,
              commitMessage: `nexus(${task.providerId}): ${task.title}`
            });
            task.status = 'merged';
          } else {
            task.status = 'approved';
          }
          this.publish(run);
          return;
        }

        task.reviewStatus = 'changes_requested';
        if (task.retryCount >= run.maxRetries) {
          task.status = 'failed';
          this.publish(run);
          return;
        }
        task.retryCount += 1;
        task.status = 'changes_requested';
        this.publish(run);
      }
    } finally {
      this.db.releaseLocks(run.projectId, task.id);
    }
  }
}
