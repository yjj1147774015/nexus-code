import React, { useEffect, useState } from 'react';
import type {
  BlackboardEntry,
  FileLock,
  PipelineRun,
  Project,
  ProviderCatalogEntry,
  ProviderId
} from '@nexuscode/contracts';
import { CheckCircle2, Lock, Network, Play, Plus, RefreshCw, ShieldCheck } from 'lucide-react';
import { api } from '../api';

interface PipelineWorkspaceProps {
  projects: Project[];
  catalog: ProviderCatalogEntry[];
  livePipelines: PipelineRun[];
}

export const PipelineWorkspace: React.FC<PipelineWorkspaceProps> = ({
  projects,
  catalog,
  livePipelines
}) => {
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [pipelines, setPipelines] = useState<PipelineRun[]>([]);
  const [blackboard, setBlackboard] = useState<BlackboardEntry[]>([]);
  const [locks, setLocks] = useState<FileLock[]>([]);

  const [title, setTitle] = useState('多智能体协同开发流水线');
  const [goal, setGoal] = useState('');
  const [plannerProviderId, setPlannerProviderId] = useState<ProviderId>('claude');
  const [reviewerProviderId, setReviewerProviderId] = useState<ProviderId>('codex');
  const [autoMerge, setAutoMerge] = useState(true);
  const [bbKey, setBbKey] = useState('');
  const [bbVal, setBbVal] = useState('');
  const [busy, setBusy] = useState(false);

  const loadData = async (pid: string) => {
    if (!pid) return;
    const [pRes, bRes] = await Promise.all([api.listPipelines(pid), api.getBlackboard(pid)]);
    setPipelines(pRes.pipelines);
    setBlackboard(bRes.entries);
    setLocks(bRes.locks);
  };

  useEffect(() => {
    if (!projectId && projects[0]) setProjectId(projects[0].id);
  }, [projects, projectId]);

  useEffect(() => {
    void loadData(projectId);
  }, [projectId]);

  useEffect(() => {
    if (livePipelines.length === 0) return;
    setPipelines((prev) => {
      const map = new Map(prev.map((p) => [p.id, p]));
      for (const lp of livePipelines) {
        if (!projectId || lp.projectId === projectId) {
          map.set(lp.id, lp);
        }
      }
      return [...map.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  }, [livePipelines, projectId]);

  const applyPreset = (preset: 'allstar' | 'china') => {
    if (preset === 'allstar') {
      setPlannerProviderId('claude');
      setReviewerProviderId('codex');
      setTitle('中外出海全明星协同 (Claude拆解 + DSH/Codex并发 + Codex审查)');
    } else {
      setPlannerProviderId('dsh');
      setReviewerProviderId('codebuddy');
      setTitle('国产大模型高性价比舰队 (DSH拆解 + Kimi/Qwen并发 + CodeBuddy审查)');
    }
  };

  const handleStartPipeline = async () => {
    if (!projectId || !goal.trim()) return;
    setBusy(true);
    try {
      await api.startPipeline({
        projectId,
        title,
        goal: goal.trim(),
        plannerProviderId,
        reviewerProviderId,
        autoMerge,
        maxRetries: 2
      });
      setGoal('');
      await loadData(projectId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 lg:col-span-5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Network className="h-4 w-4 text-cyan-400" /> Planner → Swarm → Reviewer 流水线
          </h2>
          <div className="flex gap-1.5">
            <button
              onClick={() => applyPreset('allstar')}
              className="rounded-lg border border-cyan-500/40 bg-cyan-950/30 px-2 py-1 text-[11px] text-cyan-300 hover:bg-cyan-900/40"
            >
              全明星预设
            </button>
            <button
              onClick={() => applyPreset('china')}
              className="rounded-lg border border-purple-500/40 bg-purple-950/30 px-2 py-1 text-[11px] text-purple-300 hover:bg-purple-900/40"
            >
              国产舰队预设
            </button>
          </div>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="mb-1 block text-slate-400">目标项目</label>
            <select
              value={projectId}
              onChange={(e) => setProjectId(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.defaultBranch})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-slate-400">流水线名称</label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-slate-400">主控规划 (Planner)</label>
              <select
                value={plannerProviderId}
                onChange={(e) => setPlannerProviderId(e.target.value as ProviderId)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
              >
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayNameZh}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-400">交叉审查 (Reviewer)</label>
              <select
                value={reviewerProviderId}
                onChange={(e) => setReviewerProviderId(e.target.value as ProviderId)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
              >
                {catalog.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.displayNameZh}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-slate-400">总体工程目标 (自动拆解为并行 Git Worktree DAG)</label>
            <textarea
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              rows={4}
              placeholder="例如：为订单模块增加限流中间件、对应单元测试以及中文接口文档，各模块在独立 Worktree 并行开发并交叉审查合入..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-slate-100 placeholder:text-slate-500"
            />
          </div>

          <label className="flex items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={autoMerge}
              onChange={(e) => setAutoMerge(e.target.checked)}
              className="rounded border-slate-700 bg-slate-950"
            />
            交叉审查通过后自动 Squash Merge 到目标分支
          </label>

          <button
            onClick={handleStartPipeline}
            disabled={!projectId || !goal.trim() || busy}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-600 py-2.5 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-40"
          >
            <Play className="h-4 w-4" /> 启动多智能体协同流水线
          </button>
        </div>

        {/* Shared Blackboard & File Locks */}
        <div className="border-t border-slate-800 pt-4">
          <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-300">
            <span>共享黑板 & 文件锁 (MCP Blackboard)</span>
            <button
              onClick={() => loadData(projectId)}
              className="text-slate-400 hover:text-cyan-300"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mb-2 flex gap-1.5">
            <input
              value={bbKey}
              onChange={(e) => setBbKey(e.target.value)}
              placeholder="契约 Key"
              className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs"
            />
            <input
              value={bbVal}
              onChange={(e) => setBbVal(e.target.value)}
              placeholder="共享接口/约定内容..."
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs"
            />
            <button
              onClick={async () => {
                if (!projectId || !bbKey.trim() || !bbVal.trim()) return;
                await api.postBlackboard(projectId, {
                  key: bbKey.trim(),
                  value: bbVal.trim(),
                  kind: 'contract'
                });
                setBbKey('');
                setBbVal('');
                await loadData(projectId);
              }}
              className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs hover:bg-slate-700"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          {locks.length > 0 && (
            <div className="mb-2 space-y-1">
              {locks.map((l) => (
                <div
                  key={l.filePath}
                  className="flex items-center gap-1.5 rounded bg-amber-950/30 px-2 py-1 text-[11px] text-amber-200"
                >
                  <Lock className="h-3 w-3" /> {l.filePath} ← {l.holderAgent}
                </div>
              ))}
            </div>
          )}
          <div className="max-h-36 space-y-1 overflow-y-auto">
            {blackboard.map((b) => (
              <div key={b.id} className="rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-[11px]">
                <span className="font-mono text-cyan-300">{b.key}</span>{' '}
                <span className="text-slate-500">by {b.author}</span>
                <div className="mt-0.5 text-slate-300">{b.value}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Pipeline Runs DAG View */}
      <div className="space-y-3 lg:col-span-7">
        {pipelines.length === 0 ? (
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
            尚无流水线记录。在左侧配置 Planner 与 Reviewer，即可一键自动拆单并在独立 Git Worktree 并发执行。
          </div>
        ) : (
          pipelines.map((p) => (
            <div
              key={p.id}
              className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-100">{p.title}</div>
                  <div className="mt-0.5 text-xs text-slate-400">
                    Planner: <code className="text-cyan-300">{p.plannerProviderId}</code> · Reviewer:{' '}
                    <code className="text-emerald-300">{p.reviewerProviderId}</code> · 分支{' '}
                    <code>{p.targetBranch}</code>
                  </div>
                </div>
                <span className="rounded-full bg-slate-800 px-3 py-1 font-mono text-xs text-cyan-300">
                  {p.status}
                </span>
              </div>

              {p.error && (
                <div className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/30 p-2 text-xs text-rose-300">
                  {p.error}
                </div>
              )}

              <div className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
                {p.tasks.map((t) => (
                  <div
                    key={t.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-slate-100">
                        [{t.id}] {t.title}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-cyan-300">
                        {t.providerId}
                      </span>
                    </div>
                    <p className="mt-1 text-slate-400">{t.description}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                      <span className="inline-flex items-center gap-1 text-emerald-300">
                        {t.status === 'merged' ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <ShieldCheck className="h-3.5 w-3.5 text-slate-400" />
                        )}
                        状态: {t.status} (审查: {t.reviewStatus})
                      </span>
                      {t.branch && <code className="text-slate-500">{t.branch}</code>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
