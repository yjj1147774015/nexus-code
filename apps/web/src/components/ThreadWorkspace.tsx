import React, { useEffect, useMemo, useState } from 'react';
import type {
  AccountSlot,
  Checkpoint,
  LineReviewComment,
  PermissionMode,
  Project,
  ProviderCatalogEntry,
  ProviderId,
  Thread,
  TurnRecord,
  UnifiedAgentEvent,
  WorktreeDiffSnapshot
} from '@nexuscode/contracts';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  FolderGit2,
  GitBranch,
  GitMerge,
  History,
  Loader2,
  Play,
  Plus,
  RotateCcw,
  ShieldAlert,
  Square,
  TerminalSquare,
  Wrench,
  XCircle
} from 'lucide-react';
import { api } from '../api';
import { DiffReviewer } from './DiffReviewer';

interface ThreadWorkspaceProps {
  projects: Project[];
  slots: AccountSlot[];
  catalog: ProviderCatalogEntry[];
  liveEvents: UnifiedAgentEvent[];
  onRefreshOverview: () => void;
}

export const ThreadWorkspace: React.FC<ThreadWorkspaceProps> = ({
  projects,
  slots,
  catalog,
  liveEvents,
  onRefreshOverview
}) => {
  const [selectedProjectId, setSelectedProjectId] = useState<string>(projects[0]?.id ?? '');
  const [newRepoPath, setNewRepoPath] = useState('');
  const [threads, setThreads] = useState<Thread[]>([]);
  const [selectedThreadId, setSelectedThreadId] = useState<string>('');
  const [activeThread, setActiveThread] = useState<Thread | null>(null);
  const [turns, setTurns] = useState<TurnRecord[]>([]);
  const [threadEvents, setThreadEvents] = useState<UnifiedAgentEvent[]>([]);
  const [checkpoints, setCheckpoints] = useState<Checkpoint[]>([]);
  const [diff, setDiff] = useState<WorktreeDiffSnapshot | null>(null);
  const [reviewComments, setReviewComments] = useState<LineReviewComment[]>([]);

  const [providerId, setProviderId] = useState<ProviderId>('codex');
  const [slotId, setSlotId] = useState<string>('');
  const [model, setModel] = useState<string>('');
  const [permissionMode, setPermissionMode] = useState<PermissionMode>('accept-edits');
  const [prompt, setPrompt] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [showDiffPane, setShowDiffPane] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!selectedProjectId && projects[0]) {
      setSelectedProjectId(projects[0].id);
    }
  }, [projects, selectedProjectId]);

  const loadThreads = async (projId: string) => {
    if (!projId) {
      setThreads([]);
      return;
    }
    const res = await api.listThreads(projId);
    setThreads(res.threads);
    if (res.threads.length > 0 && !res.threads.some((t) => t.id === selectedThreadId)) {
      setSelectedThreadId(res.threads[0]!.id);
    }
  };

  useEffect(() => {
    void loadThreads(selectedProjectId);
  }, [selectedProjectId]);

  const loadThreadDetail = async (thrId: string) => {
    if (!thrId) {
      setActiveThread(null);
      setTurns([]);
      setThreadEvents([]);
      setCheckpoints([]);
      setDiff(null);
      return;
    }
    const [detail, diffRes] = await Promise.all([
      api.getThreadDetail(thrId),
      api.getThreadDiff(thrId)
    ]);
    setActiveThread(detail.thread);
    setTurns(detail.turns);
    setThreadEvents(detail.events);
    setCheckpoints(detail.checkpoints);
    setDiff(diffRes.diff);
    setProviderId(detail.thread.providerId);
    setSlotId(detail.thread.slotId ?? '');
    setModel(detail.thread.model ?? '');
    setPermissionMode(detail.thread.permissionMode);
  };

  useEffect(() => {
    void loadThreadDetail(selectedThreadId);
  }, [selectedThreadId]);

  // Merge live WebSocket events for active thread
  useEffect(() => {
    if (!selectedThreadId || liveEvents.length === 0) return;
    const relevant = liveEvents.filter((e) => e.threadId === selectedThreadId);
    if (relevant.length === 0) return;
    setThreadEvents((prev) => {
      const seen = new Set(prev.map((p) => p.id));
      const added = relevant.filter((r) => !seen.has(r.id));
      if (added.length === 0) return prev;
      return [...prev, ...added];
    });
    const last = relevant[relevant.length - 1];
    if (last && (last.type === 'turn.completed' || last.type === 'turn.failed' || last.type === 'worktree.diff')) {
      void loadThreadDetail(selectedThreadId);
    }
  }, [liveEvents, selectedThreadId]);

  const providerSlots = useMemo(
    () => slots.filter((s) => s.providerId === providerId && s.enabled),
    [slots, providerId]
  );

  const selectedCatalog = useMemo(
    () => catalog.find((c) => c.id === providerId),
    [catalog, providerId]
  );

  const pendingApprovals = useMemo(() => {
    const resolvedIds = new Set(
      threadEvents
        .filter((e) => e.type === 'agent.permission_resolved')
        .map((e) => (e as Extract<UnifiedAgentEvent, { type: 'agent.permission_resolved' }>).requestId)
    );
    return threadEvents
      .filter((e) => e.type === 'agent.permission_request')
      .map((e) => (e as Extract<UnifiedAgentEvent, { type: 'agent.permission_request' }>).request)
      .filter((req) => !resolvedIds.has(req.requestId));
  }, [threadEvents]);

  const handleAddProject = async () => {
    setErrorMsg(null);
    let targetPath = newRepoPath.trim();
    if (!targetPath && window.nexusDesktop?.pickDirectory) {
      targetPath = (await window.nexusDesktop.pickDirectory()) || '';
    }
    if (!targetPath) return;
    try {
      const res = await api.addProject(targetPath);
      setNewRepoPath('');
      onRefreshOverview();
      setSelectedProjectId(res.project.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateThread = async () => {
    if (!selectedProjectId) return;
    setErrorMsg(null);
    try {
      const title = newTitle.trim() || `${providerId} 协同任务 ${new Date().toLocaleTimeString()}`;
      const res = await api.createThread({
        projectId: selectedProjectId,
        title,
        providerId,
        slotId: slotId || null,
        model: model || null,
        permissionMode,
        useWorktree: true
      });
      setNewTitle('');
      await loadThreads(selectedProjectId);
      setSelectedThreadId(res.thread.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSendTurn = async () => {
    if (!selectedThreadId || !prompt.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const text = prompt.trim();
      setPrompt('');
      const comments = [...reviewComments];
      setReviewComments([]);
      await api.sendTurn(selectedThreadId, {
        prompt: text,
        providerId,
        slotId: slotId || null,
        model: model || null,
        permissionMode,
        reviewComments: comments.length > 0 ? comments : undefined,
        wait: false
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApproval = async (
    requestId: string,
    decision: 'allow_once' | 'allow_always' | 'reject'
  ) => {
    try {
      await api.respondApproval(requestId, decision);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="grid h-full grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left Sidebar: Projects & Threads */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-3.5 lg:col-span-3">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-400">
            <span className="flex items-center gap-1.5">
              <FolderGit2 className="h-3.5 w-3.5 text-cyan-400" /> 项目仓库
            </span>
          </div>
          <select
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-slate-100 focus:border-cyan-500 focus:outline-none"
          >
            {projects.length === 0 && <option value="">请先添加本地 Git 仓库...</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.defaultBranch})
              </option>
            ))}
          </select>

          <div className="flex gap-1.5">
            <input
              value={newRepoPath}
              onChange={(e) => setNewRepoPath(e.target.value)}
              placeholder="输入或选择本地仓库路径..."
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <button
              onClick={handleAddProject}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" /> 导入
            </button>
          </div>
        </div>

        <div className="border-t border-slate-800 pt-3">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-slate-400">
            <span>协同会话 ({threads.length})</span>
          </div>
          <div className="mb-2 flex gap-1.5">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="新任务标题（自动建 Worktree）"
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <button
              onClick={handleCreateThread}
              disabled={!selectedProjectId}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-cyan-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-cyan-500 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" /> 新建
            </button>
          </div>

          <div className="max-h-64 space-y-1.5 overflow-y-auto lg:max-h-[calc(100vh-360px)]">
            {threads.map((t) => {
              const active = t.id === selectedThreadId;
              return (
                <button
                  key={t.id}
                  onClick={() => setSelectedThreadId(t.id)}
                  className={`w-full rounded-xl border p-2.5 text-left transition ${
                    active
                      ? 'border-cyan-500/60 bg-cyan-950/30'
                      : 'border-slate-800/80 bg-slate-950/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-slate-100">{t.title}</span>
                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-cyan-300">
                      {t.providerId}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                    <span className="truncate">{t.model || 'default'}</span>
                    <span
                      className={
                        t.status === 'running'
                          ? 'text-cyan-400'
                          : t.status === 'waiting_approval'
                            ? 'text-amber-400'
                            : t.status === 'failed'
                              ? 'text-rose-400'
                              : 'text-emerald-400'
                      }
                    >
                      {t.status}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Center: Agent Conversation, Mid-Thread Handoff & Approvals */}
      <div className="flex flex-col rounded-2xl border border-slate-800/80 bg-slate-900/50 lg:col-span-5">
        {/* Top Control Bar: Mid-thread Agent/Slot/Mode Switcher */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-1.5">
            <ArrowRightLeft className="h-3.5 w-3.5 text-cyan-400" />
            <select
              value={providerId}
              onChange={(e) => {
                const next = e.target.value as ProviderId;
                setProviderId(next);
                setSlotId('');
                const cat = catalog.find((c) => c.id === next);
                setModel(cat?.defaultModels[0] ?? 'default');
              }}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-medium text-slate-100"
            >
              {catalog.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.region === 'china' ? '🇨🇳 ' : c.region === 'overseas' ? '🌐 ' : '⚙️ '}
                  {c.displayNameZh}
                </option>
              ))}
            </select>
          </div>

          <select
            value={slotId}
            onChange={(e) => setSlotId(e.target.value)}
            className="max-w-[160px] rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
          >
            <option value="">自动最优槽位</option>
            {providerSlots.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label} ({s.health})
              </option>
            ))}
          </select>

          <input
            value={model}
            onChange={(e) => setModel(e.target.value)}
            list="nexus-model-suggestions"
            placeholder="模型 ID"
            className="w-32 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-mono text-slate-200"
          />
          <datalist id="nexus-model-suggestions">
            {(selectedCatalog?.defaultModels ?? []).map((m) => (
              <option key={m} value={m} />
            ))}
          </datalist>

          <select
            value={permissionMode}
            onChange={(e) => setPermissionMode(e.target.value as PermissionMode)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
          >
            <option value="supervised">人工审批 (Supervised)</option>
            <option value="accept-edits">自动改文件 (Accept Edits)</option>
            <option value="auto">智能托管 (Auto)</option>
            <option value="full-access">全自动沙箱 (Full Access)</option>
          </select>

          <button
            onClick={() => setShowDiffPane(!showDiffPane)}
            className="ml-auto rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
          >
            {showDiffPane ? '隐藏 Diff' : '显示 Diff'}
          </button>
        </div>

        {errorMsg && (
          <div className="mx-4 mt-3 flex items-center gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
            <span className="break-all">{errorMsg}</span>
          </div>
        )}

        {/* Pending Approvals (Interactive Desktop & Mobile Remote) */}
        {pendingApprovals.length > 0 && (
          <div className="mx-4 mt-3 space-y-2">
            {pendingApprovals.map((req) => (
              <div
                key={req.requestId}
                className="rounded-xl border border-amber-500/50 bg-amber-950/30 p-3"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
                  <ShieldAlert className="h-4 w-4" />
                  <span>
                    [{req.providerId}] 请求执行权限：{req.title}
                  </span>
                </div>
                <pre className="mt-2 max-h-24 overflow-auto rounded bg-slate-950/90 p-2 font-mono text-[11px] text-slate-300">
                  {req.command || req.description}
                </pre>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  <button
                    onClick={() => handleApproval(req.requestId, 'allow_once')}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> 允许本次
                  </button>
                  <button
                    onClick={() => handleApproval(req.requestId, 'allow_always')}
                    className="inline-flex items-center gap-1 rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-cyan-500"
                  >
                    总是允许
                  </button>
                  <button
                    onClick={() => handleApproval(req.requestId, 'reject')}
                    className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500"
                  >
                    <XCircle className="h-3.5 w-3.5" /> 拒绝
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Event Stream & Turn Timeline */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {!activeThread ? (
            <div className="flex h-full flex-col items-center justify-center py-12 text-center text-sm text-slate-400">
              <TerminalSquare className="mb-3 h-10 w-10 text-slate-600" />
              <p>选择或新建一个协同会话，随时在同线程切换 Codex / Claude / AGY / DSH / Kimi / Qwen。</p>
            </div>
          ) : (
            <>
              {turns.map((t) => (
                <div key={t.id} className="space-y-2 rounded-xl border border-slate-800/80 bg-slate-950/60 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-cyan-300">你 → {t.providerId} ({t.model})</span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {t.status} · {t.durationMs}ms
                    </span>
                  </div>
                  <div className="whitespace-pre-wrap rounded-lg bg-slate-900/90 p-2.5 text-xs text-slate-100">
                    {t.userPrompt}
                  </div>
                  {t.thoughtText && (
                    <details className="rounded-lg border border-slate-800 bg-slate-900/40 px-2.5 py-1.5 text-xs text-slate-400">
                      <summary className="cursor-pointer font-medium text-slate-300">
                        思考链 (Thinking)
                      </summary>
                      <pre className="mt-1.5 whitespace-pre-wrap font-mono text-[11px]">
                        {t.thoughtText}
                      </pre>
                    </details>
                  )}
                  {t.assistantText && (
                    <div className="whitespace-pre-wrap rounded-lg border border-slate-800/80 bg-[#0d1424] p-2.5 text-xs leading-relaxed text-slate-200">
                      {t.assistantText}
                    </div>
                  )}
                  {t.error && (
                    <div className="rounded-lg border border-rose-500/40 bg-rose-950/30 p-2 text-xs text-rose-300">
                      {t.error}
                    </div>
                  )}
                </div>
              ))}

              {/* Live streaming events tail */}
              {threadEvents
                .filter(
                  (e) =>
                    e.type === 'agent.handoff' ||
                    e.type === 'agent.failover' ||
                    e.type === 'agent.tool_call' ||
                    e.type === 'worktree.checkpoint'
                )
                .slice(-12)
                .map((e) => (
                  <div
                    key={e.id}
                    className={`flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs ${
                      e.type === 'agent.failover'
                        ? 'border-amber-500/40 bg-amber-950/30 text-amber-200'
                        : e.type === 'agent.handoff'
                          ? 'border-purple-500/40 bg-purple-950/30 text-purple-200'
                          : 'border-slate-800 bg-slate-900/60 text-slate-300'
                    }`}
                  >
                    {e.type === 'agent.tool_call' && <Wrench className="h-3.5 w-3.5 text-cyan-400" />}
                    {e.type === 'agent.handoff' && (
                      <ArrowRightLeft className="h-3.5 w-3.5 text-purple-400" />
                    )}
                    {e.type === 'agent.failover' && (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    {e.type === 'worktree.checkpoint' && (
                      <History className="h-3.5 w-3.5 text-emerald-400" />
                    )}
                    <span className="truncate">
                      {e.type === 'agent.handoff'
                        ? `上下文交接：${e.fromProvider} → ${e.toProvider} (${e.reason})`
                        : e.type === 'agent.failover'
                          ? e.message
                          : e.type === 'agent.tool_call'
                            ? `工具调用 [${e.toolName}]: ${e.title}`
                            : e.type === 'worktree.checkpoint'
                              ? `快照已保存: ${e.label} (${e.commitSha.slice(0, 7)})`
                              : ''}
                    </span>
                  </div>
                ))}
            </>
          )}
        </div>

        {/* Prompt Input */}
        <div className="border-t border-slate-800 p-3">
          {reviewComments.length > 0 && (
            <div className="mb-2 text-xs text-amber-300">
              将随本次指令附带 {reviewComments.length} 条行级 Diff 审查意见进行交接修复
            </div>
          )}
          <div className="flex gap-2">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  void handleSendTurn();
                }
              }}
              rows={3}
              placeholder="输入任务指令...（切换上方 Agent 可无损移交当前 Worktree 上下文，Ctrl/Cmd+Enter 发送）"
              className="flex-1 resize-none rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
            <div className="flex flex-col gap-2">
              <button
                onClick={handleSendTurn}
                disabled={!selectedThreadId || !prompt.trim() || busy}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-cyan-600 px-4 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-40"
              >
                {busy || activeThread?.status === 'running' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                执行
              </button>
              {activeThread?.status === 'running' && (
                <button
                  onClick={() => api.cancelThread(activeThread.id)}
                  className="inline-flex items-center justify-center gap-1 rounded-xl border border-rose-500/40 bg-rose-950/40 px-3 py-1.5 text-xs text-rose-300 hover:bg-rose-900/50"
                >
                  <Square className="h-3 w-3" /> 中止
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Right Pane: Worktree Diff, Line Review & Checkpoint Rollback */}
      {showDiffPane && (
        <div className="flex flex-col gap-3 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-3.5 lg:col-span-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <GitBranch className="h-4 w-4 text-cyan-400" /> Worktree 实时审查
            </div>
            {activeThread && (
              <div className="flex items-center gap-1.5">
                <button
                  onClick={async () => {
                    await api.createCheckpoint(activeThread.id, 'Manual save');
                    await loadThreadDetail(activeThread.id);
                  }}
                  className="rounded-lg border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                >
                  打快照
                </button>
                <button
                  onClick={async () => {
                    const res = await api.mergeThread(activeThread.id);
                    setErrorMsg(null);
                    alert(`已 Squash Merge 到 ${res.targetBranch} (${res.mergedCommitSha.slice(0, 7)})`);
                    await loadThreadDetail(activeThread.id);
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-500"
                >
                  <GitMerge className="h-3.5 w-3.5" /> 合入主分支
                </button>
              </div>
            )}
          </div>

          {checkpoints.length > 0 && (
            <div className="space-y-1 rounded-xl border border-slate-800 bg-slate-950/60 p-2.5">
              <div className="text-[11px] font-medium text-slate-400">检查点回滚 (Checkpoints)</div>
              {checkpoints.slice(0, 4).map((cp) => (
                <div key={cp.id} className="flex items-center justify-between text-[11px]">
                  <span className="truncate text-slate-300">
                    <code className="text-cyan-400">{cp.commitSha.slice(0, 7)}</code> {cp.label}
                  </span>
                  <button
                    onClick={async () => {
                      if (!activeThread) return;
                      await api.rollbackCheckpoint(activeThread.id, cp.id);
                      await loadThreadDetail(activeThread.id);
                    }}
                    className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200"
                  >
                    <RotateCcw className="h-3 w-3" /> 回滚
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="flex-1 overflow-y-auto">
            <DiffReviewer
              diff={diff}
              comments={reviewComments}
              onAddComment={(c) => setReviewComments((prev) => [...prev, c])}
              onRemoveComment={(idx) =>
                setReviewComments((prev) => prev.filter((_, i) => i !== idx))
              }
            />
          </div>
        </div>
      )}
    </div>
  );
};
