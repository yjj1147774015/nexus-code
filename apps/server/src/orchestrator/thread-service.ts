import {
  BUILT_IN_PROVIDERS,
  type ApprovalDecision,
  type LineReviewComment,
  type PendingApproval,
  type PermissionMode,
  type ProviderId,
  type Thread,
  type TokenUsage,
  type TurnRecord,
  type UnifiedAgentEvent,
  type WorktreeDiffSnapshot
} from '@nexuscode/contracts';
import { buildAgentMcpInjection } from '@nexuscode/mcp-bridge';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { GitWorktreeManager } from '../git/worktree-manager.js';
import { AccountPoolManager, classifyAgentFailure } from '../pool/account-pool-manager.js';
import { DriverRegistry } from '../providers/driver-registry.js';
import { NexusDatabase } from '../storage/database.js';
import { buildContextHandoffPacket, formatHandoffPrompt } from './context-handoff.js';

export interface ThreadServiceConfig {
  nexusHome: string;
  mcpStdioScriptPath: string;
  getMcpHttpUrl: () => string;
  authToken?: string;
}

export class ThreadService extends EventEmitter {
  private readonly activeControllers = new Map<string, AbortController>();
  private readonly pendingApprovals = new Map<
    string,
    {
      approval: PendingApproval;
      resolve: (decision: { decision: ApprovalDecision; note?: string }) => void;
    }
  >();

  constructor(
    private readonly db: NexusDatabase,
    private readonly worktrees: GitWorktreeManager,
    private readonly pool: AccountPoolManager,
    private readonly drivers: DriverRegistry,
    private readonly config: ThreadServiceConfig
  ) {
    super();
  }

  private emitEvent(event: UnifiedAgentEvent): void {
    this.db.appendEvent(event);
    this.emit('agentEvent', event);
  }

  private emitThreadUpdated(thread: Thread): void {
    this.emit('threadUpdated', thread);
  }

  async createThread(input: {
    projectId: string;
    title: string;
    providerId: ProviderId;
    slotId?: string | null;
    model?: string | null;
    permissionMode?: PermissionMode;
    useWorktree?: boolean;
  }): Promise<Thread> {
    const project = this.db.getProject(input.projectId);
    if (!project) {
      throw new Error(`Project not found: ${input.projectId}`);
    }

    const acquired = this.pool.acquireSlot(input.providerId, input.slotId);
    const catalog = BUILT_IN_PROVIDERS.find((p) => p.id === input.providerId);
    const defaultModel = input.model ?? acquired?.modelOverride ?? catalog?.defaultModels[0] ?? 'default';

    let worktreeId: string | null = null;
    if (input.useWorktree !== false && project.isGitRepo) {
      const wt = await this.worktrees.createWorktree({
        projectId: project.id,
        repoPath: project.repoPath,
        label: input.title,
        ownerType: 'thread',
        ownerId: 'pending'
      });
      worktreeId = wt.id;
    }

    const thread = this.db.createThread({
      projectId: project.id,
      title: input.title,
      providerId: input.providerId,
      slotId: acquired?.id ?? null,
      model: defaultModel,
      permissionMode: input.permissionMode ?? 'accept-edits',
      worktreeId
    });
    this.emitThreadUpdated(thread);
    return thread;
  }

  resolveApproval(requestId: string, decision: ApprovalDecision, note?: string): boolean {
    const entry = this.pendingApprovals.get(requestId);
    if (!entry) return false;
    this.pendingApprovals.delete(requestId);
    this.emitEvent({
      id: `evt_${randomUUID().slice(0, 10)}`,
      seq: this.db.nextEventSeq(),
      threadId: entry.approval.threadId,
      turnId: entry.approval.turnId,
      providerId: entry.approval.providerId,
      slotId: 'approval',
      timestamp: new Date().toISOString(),
      type: 'agent.permission_resolved',
      requestId,
      decision,
      note: note ?? null
    });
    entry.resolve({ decision, note });
    return true;
  }

  cancelThread(threadId: string): boolean {
    const ctrl = this.activeControllers.get(threadId);
    if (!ctrl) return false;
    ctrl.abort();
    return true;
  }

  async getThreadDiff(threadId: string): Promise<WorktreeDiffSnapshot | null> {
    const thread = this.db.getThread(threadId);
    if (!thread?.worktreeId) return null;
    const wt = this.db.getWorktree(thread.worktreeId);
    if (!wt) return null;
    return this.worktrees.captureDiff(wt.id, wt.path, wt.branch, wt.baseRef);
  }

  async sendTurn(input: {
    threadId: string;
    prompt: string;
    providerId?: ProviderId;
    slotId?: string | null;
    model?: string | null;
    permissionMode?: PermissionMode;
    reviewComments?: LineReviewComment[];
  }): Promise<TurnRecord> {
    let thread: Thread | null = this.db.getThread(input.threadId);
    if (!thread) throw new Error(`Thread not found: ${input.threadId}`);
    const threadId = thread.id;
    let currentThread: Thread = thread;
    if (this.activeControllers.has(threadId)) {
      throw new Error(`Thread ${threadId} already has an active turn running`);
    }

    const project = this.db.getProject(currentThread.projectId);
    if (!project) throw new Error(`Project not found: ${currentThread.projectId}`);

    const previousProvider = currentThread.providerId;
    const previousSlotId = currentThread.slotId ?? 'none';
    const targetProvider = input.providerId ?? currentThread.providerId;
    const permissionMode = input.permissionMode ?? currentThread.permissionMode;

    const initialSlot = this.pool.acquireSlot(
      targetProvider,
      input.slotId !== undefined ? input.slotId : (targetProvider === previousProvider ? currentThread.slotId : null)
    );
    if (!initialSlot) {
      throw new Error(`No enabled healthy account slot available for provider "${targetProvider}"`);
    }

    const catalog = BUILT_IN_PROVIDERS.find((p) => p.id === targetProvider);
    const initialModel =
      input.model ??
      initialSlot.modelOverride ??
      (targetProvider === previousProvider ? currentThread.model : null) ??
      catalog?.defaultModels[0] ??
      'default';

    const turnId = `turn_${randomUUID().slice(0, 10)}`;
    const turnStartedAt = Date.now();
    const abortController = new AbortController();
    this.activeControllers.set(threadId, abortController);

    const turn: TurnRecord = {
      id: turnId,
      threadId,
      providerId: targetProvider,
      slotId: initialSlot.id,
      model: initialModel,
      userPrompt: input.prompt,
      assistantText: '',
      thoughtText: '',
      status: 'running',
      usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
      durationMs: 0,
      error: null,
      createdAt: new Date().toISOString(),
      completedAt: null
    };
    this.db.insertTurn(turn);

    const wt = currentThread.worktreeId ? this.db.getWorktree(currentThread.worktreeId) : null;
    const cwd = wt ? wt.path : project.repoPath;

    const priorTurns = this.db.listTurns(threadId).filter((t) => t.id !== turnId);
    const switchingProvider = priorTurns.length > 0 && targetProvider !== previousProvider;
    const hasReviewComments = Boolean(input.reviewComments && input.reviewComments.length > 0);

    let effectivePrompt = input.prompt;
    if (switchingProvider || hasReviewComments) {
      const diff = wt ? await this.worktrees.captureDiff(wt.id, wt.path, wt.branch, wt.baseRef) : null;
      const packet = buildContextHandoffPacket({
        goal: currentThread.title,
        turns: priorTurns,
        diff,
        reviewComments: input.reviewComments
      });
      effectivePrompt = formatHandoffPrompt(packet, input.prompt);

      if (switchingProvider) {
        this.emitEvent({
          id: `evt_${randomUUID().slice(0, 10)}`,
          seq: this.db.nextEventSeq(),
          threadId,
          turnId,
          providerId: targetProvider,
          slotId: initialSlot.id,
          timestamp: new Date().toISOString(),
          type: 'agent.handoff',
          fromProvider: previousProvider,
          fromSlotId: previousSlotId,
          toProvider: targetProvider,
          toSlotId: initialSlot.id,
          reason: 'User switched active agent mid-thread',
          summaryPreview: packet.summary
        });
      }
    }

    currentThread = this.db.updateThread(threadId, {
      providerId: targetProvider,
      slotId: initialSlot.id,
      model: initialModel,
      permissionMode,
      status: 'running'
    })!;
    this.emitThreadUpdated(currentThread);

    const excludedSlots = new Set<string>();
    let currentProvider = targetProvider;
    let currentSlot = initialSlot;
    let currentModel = initialModel;
    let attemptPrompt = effectivePrompt;
    let lastError = '';
    const maxAttempts = 4;

    try {
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const driver = this.drivers.resolveDriver({ providerId: currentProvider, slot: currentSlot });
        const mcpInjection = await buildAgentMcpInjection({
          providerId: currentProvider,
          runtimeDir: join(this.config.nexusHome, 'runtime', threadId),
          mcpStdioScriptPath: this.config.mcpStdioScriptPath,
          mcpHttpUrl: this.config.getMcpHttpUrl(),
          authToken: this.config.authToken,
          projectId: project.id,
          taskId: threadId,
          agentId: `${currentProvider}:${currentSlot.label}`
        });

        this.emitEvent({
          id: `evt_${randomUUID().slice(0, 10)}`,
          seq: this.db.nextEventSeq(),
          threadId,
          turnId,
          providerId: currentProvider,
          slotId: currentSlot.id,
          timestamp: new Date().toISOString(),
          type: 'turn.started',
          model: currentModel,
          transport: BUILT_IN_PROVIDERS.find((p) => p.id === currentProvider)?.preferredTransport ?? 'acp-stdio',
          permissionMode,
          worktreeId: wt?.id ?? null
        });

        let accumulatedAssistant = '';
        let accumulatedThought = '';
        let capturedUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };

        try {
          const nativeSessionId = currentThread.nativeSessions[currentSlot.id] ?? null;
          const result = await driver.runTurn(
            {
              threadId,
              turnId,
              providerId: currentProvider,
              slot: currentSlot,
              model: currentModel,
              prompt: attemptPrompt,
              cwd,
              permissionMode,
              nativeSessionId,
              mcpInjection,
              runtimeDir: join(this.config.nexusHome, 'runtime', threadId),
              abortSignal: abortController.signal
            },
            {
              onThought: (text) => {
                accumulatedThought += text;
                this.emitEvent({
                  id: `evt_${randomUUID().slice(0, 10)}`,
                  seq: this.db.nextEventSeq(),
                  threadId,
                  turnId,
                  providerId: currentProvider,
                  slotId: currentSlot.id,
                  timestamp: new Date().toISOString(),
                  type: 'agent.thought',
                  text
                });
              },
              onDelta: (text) => {
                accumulatedAssistant += text;
                this.emitEvent({
                  id: `evt_${randomUUID().slice(0, 10)}`,
                  seq: this.db.nextEventSeq(),
                  threadId,
                  turnId,
                  providerId: currentProvider,
                  slotId: currentSlot.id,
                  timestamp: new Date().toISOString(),
                  type: 'agent.delta',
                  text
                });
              },
              onToolCall: (call) => {
                this.emitEvent({
                  id: `evt_${randomUUID().slice(0, 10)}`,
                  seq: this.db.nextEventSeq(),
                  threadId,
                  turnId,
                  providerId: currentProvider,
                  slotId: currentSlot.id,
                  timestamp: new Date().toISOString(),
                  type: 'agent.tool_call',
                  ...call
                });
              },
              onToolResult: (res) => {
                this.emitEvent({
                  id: `evt_${randomUUID().slice(0, 10)}`,
                  seq: this.db.nextEventSeq(),
                  threadId,
                  turnId,
                  providerId: currentProvider,
                  slotId: currentSlot.id,
                  timestamp: new Date().toISOString(),
                  type: 'agent.tool_result',
                  ...res
                });
              },
              onPermissionRequest: async (approvalReq) => {
                this.db.updateThread(threadId, { status: 'waiting_approval' });
                this.emitEvent({
                  id: `evt_${randomUUID().slice(0, 10)}`,
                  seq: this.db.nextEventSeq(),
                  threadId,
                  turnId,
                  providerId: currentProvider,
                  slotId: currentSlot.id,
                  timestamp: new Date().toISOString(),
                  type: 'agent.permission_request',
                  request: approvalReq
                });
                return new Promise((resolve) => {
                  this.pendingApprovals.set(approvalReq.requestId, {
                    approval: approvalReq,
                    resolve: (decision) => {
                      this.db.updateThread(threadId, { status: 'running' });
                      resolve(decision);
                    }
                  });
                });
              },
              onUsage: (u) => {
                capturedUsage = u;
                this.emitEvent({
                  id: `evt_${randomUUID().slice(0, 10)}`,
                  seq: this.db.nextEventSeq(),
                  threadId,
                  turnId,
                  providerId: currentProvider,
                  slotId: currentSlot.id,
                  timestamp: new Date().toISOString(),
                  type: 'turn.usage',
                  usage: u
                });
              }
            }
          );

          const durationMs = Date.now() - turnStartedAt;
          const finalText = result.finalText || accumulatedAssistant;
          const finalThought = result.thoughtText || accumulatedThought;
          const totalTokens =
            (result.usage.inputTokens || capturedUsage.inputTokens) +
            (result.usage.outputTokens || capturedUsage.outputTokens);
          this.pool.incrementSlotUsage(currentSlot.id, totalTokens);

          const updatedNativeSessions: Record<string, string> = { ...currentThread.nativeSessions };
          if (result.nativeSessionId) {
            updatedNativeSessions[currentSlot.id] = result.nativeSessionId;
          }

          if (wt) {
            const cp = await this.worktrees.createCheckpoint({
              worktreeId: wt.id,
              threadId,
              turnId,
              label: `Turn by ${currentProvider}`
            });
            this.emitEvent({
              id: `evt_${randomUUID().slice(0, 10)}`,
              seq: this.db.nextEventSeq(),
              threadId,
              turnId,
              providerId: currentProvider,
              slotId: currentSlot.id,
              timestamp: new Date().toISOString(),
              type: 'worktree.checkpoint',
              checkpointId: cp.id,
              commitSha: cp.commitSha,
              label: cp.label
            });

            const diff = await this.worktrees.captureDiff(wt.id, wt.path, wt.branch, wt.baseRef);
            this.emitEvent({
              id: `evt_${randomUUID().slice(0, 10)}`,
              seq: this.db.nextEventSeq(),
              threadId,
              turnId,
              providerId: currentProvider,
              slotId: currentSlot.id,
              timestamp: new Date().toISOString(),
              type: 'worktree.diff',
              diff
            });
          }

          this.db.updateTurn(turnId, {
            providerId: currentProvider,
            slotId: currentSlot.id,
            model: currentModel,
            assistantText: finalText,
            thoughtText: finalThought,
            status: 'completed',
            usage: result.usage,
            durationMs,
            completedAt: new Date().toISOString()
          });

          currentThread = this.db.updateThread(threadId, {
            providerId: currentProvider,
            slotId: currentSlot.id,
            model: currentModel,
            nativeSessions: updatedNativeSessions,
            status: 'idle'
          })!;
          this.emitThreadUpdated(currentThread);

          this.emitEvent({
            id: `evt_${randomUUID().slice(0, 10)}`,
            seq: this.db.nextEventSeq(),
            threadId,
            turnId,
            providerId: currentProvider,
            slotId: currentSlot.id,
            timestamp: new Date().toISOString(),
            type: 'turn.completed',
            finalText,
            durationMs,
            nativeSessionId: result.nativeSessionId
          });

          return this.db.listTurns(threadId).find((t) => t.id === turnId)!;
        } catch (err) {
          if (abortController.signal.aborted) {
            throw new Error('Turn cancelled by user');
          }

          lastError = err instanceof Error ? err.message : String(err);
          const category = classifyAgentFailure(lastError);
          excludedSlots.add(currentSlot.id);
          this.pool.markSlotFailure(currentSlot.id, category, lastError);

          if (category === 'rate_limit_429' || category === 'quota_exhausted' || category === 'auth_error') {
            const nextTarget = this.pool.findFailoverTarget(currentProvider, excludedSlots);
            if (nextTarget) {
              const diff = wt ? await this.worktrees.captureDiff(wt.id, wt.path, wt.branch, wt.baseRef) : null;
              const packet = buildContextHandoffPacket({
                goal: currentThread.title,
                turns: this.db.listTurns(threadId).filter((t) => t.id !== turnId),
                diff,
                pendingErrors: [`[${currentProvider}/${currentSlot.label}] ${category}: ${lastError}`]
              });
              attemptPrompt = formatHandoffPrompt(packet, input.prompt);

              this.emitEvent({
                id: `evt_${randomUUID().slice(0, 10)}`,
                seq: this.db.nextEventSeq(),
                threadId,
                turnId,
                providerId: nextTarget.providerId,
                slotId: nextTarget.slot.id,
                timestamp: new Date().toISOString(),
                type: 'agent.failover',
                failedProvider: currentProvider,
                failedSlotId: currentSlot.id,
                failureCategory: category,
                nextProvider: nextTarget.providerId,
                nextSlotId: nextTarget.slot.id,
                message: `Auto-failed over from ${currentProvider} (${currentSlot.label}) to ${nextTarget.providerId} (${nextTarget.slot.label}) after ${category}`
              });

              currentProvider = nextTarget.providerId;
              currentSlot = nextTarget.slot;
              const nextCatalog = BUILT_IN_PROVIDERS.find((p) => p.id === currentProvider);
              currentModel = currentSlot.modelOverride ?? nextCatalog?.defaultModels[0] ?? 'default';
              continue;
            }
          }

          throw err;
        }
      }

      throw new Error(lastError || 'Exhausted failover retries');
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : String(err);
      const durationMs = Date.now() - turnStartedAt;
      const cancelled = abortController.signal.aborted;

      this.db.updateTurn(turnId, {
        status: cancelled ? 'cancelled' : 'failed',
        durationMs,
        error: errorMsg,
        completedAt: new Date().toISOString()
      });
      currentThread = this.db.updateThread(threadId, { status: cancelled ? 'idle' : 'failed' })!;
      this.emitThreadUpdated(currentThread);

      this.emitEvent({
        id: `evt_${randomUUID().slice(0, 10)}`,
        seq: this.db.nextEventSeq(),
        threadId,
        turnId,
        providerId: currentProvider,
        slotId: currentSlot.id,
        timestamp: new Date().toISOString(),
        type: 'turn.failed',
        error: errorMsg,
        category: classifyAgentFailure(errorMsg),
        recoverable: false
      });

      throw err;
    } finally {
      this.activeControllers.delete(threadId);
    }
  }
}
