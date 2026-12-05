import React, { useEffect, useState } from 'react';
import type { ArenaRun, Project, ProviderCatalogEntry, ProviderId } from '@nexuscode/contracts';
import { GitMerge, Swords, Trophy } from 'lucide-react';
import { api } from '../api';
import { DiffReviewer } from './DiffReviewer';

interface ArenaWorkspaceProps {
  projects: Project[];
  catalog: ProviderCatalogEntry[];
  liveArenas: ArenaRun[];
}

export const ArenaWorkspace: React.FC<ArenaWorkspaceProps> = ({
  projects,
  catalog,
  liveArenas
}) => {
  const [projectId, setProjectId] = useState(projects[0]?.id ?? '');
  const [arenas, setArenas] = useState<ArenaRun[]>([]);
  const [selectedProviders, setSelectedProviders] = useState<ProviderId[]>([
    'codex',
    'claude',
    'dsh'
  ]);
  const [prompt, setPrompt] = useState('');
  const [verifyCommand, setVerifyCommand] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!projectId && projects[0]) setProjectId(projects[0].id);
  }, [projects, projectId]);

  const loadArenas = async (pid: string) => {
    if (!pid) return;
    const res = await api.listArenas(pid);
    setArenas(res.arenas);
  };

  useEffect(() => {
    void loadArenas(projectId);
  }, [projectId]);

  useEffect(() => {
    if (liveArenas.length === 0) return;
    setArenas((prev) => {
      const map = new Map(prev.map((a) => [a.id, a]));
      for (const la of liveArenas) {
        if (!projectId || la.projectId === projectId) map.set(la.id, la);
      }
      return [...map.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    });
  }, [liveArenas, projectId]);

  const toggleProvider = (id: ProviderId) => {
    setSelectedProviders((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 6)
    );
  };

  const handleStart = async () => {
    if (!projectId || !prompt.trim() || selectedProviders.length === 0) return;
    setBusy(true);
    try {
      await api.startArena({
        projectId,
        prompt: prompt.trim(),
        verifyCommand: verifyCommand.trim() || null,
        contenders: selectedProviders.map((providerId) => ({ providerId }))
      });
      setPrompt('');
      await loadArenas(projectId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Swords className="h-4 w-4 text-cyan-400" /> Worktree 多智能体同题赛马场 (Best-of-N Arena)
          </h2>
          <select
            value={projectId}
            onChange={(e) => setProjectId(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {catalog
            .filter((c) => c.id !== 'custom-acp')
            .map((c) => {
              const selected = selectedProviders.includes(c.id);
              return (
                <button
                  key={c.id}
                  onClick={() => toggleProvider(c.id)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                    selected
                      ? 'border-cyan-500 bg-cyan-950/60 text-cyan-200'
                      : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-600'
                  }`}
                >
                  {c.region === 'china' ? '🇨🇳 ' : '🌐 '}
                  {c.displayNameZh}
                </button>
              );
            })}
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-12">
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={2}
            placeholder="输入同一道难题，同时发给所有选中的 Agent 在隔离 Worktree 中并发实现..."
            className="rounded-xl border border-slate-700 bg-slate-950 p-3 text-xs text-slate-100 md:col-span-7"
          />
          <input
            value={verifyCommand}
            onChange={(e) => setVerifyCommand(e.target.value)}
            placeholder="验收命令（可选，如 pnpm test）"
            className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-mono text-slate-100 md:col-span-3"
          />
          <button
            onClick={handleStart}
            disabled={!projectId || !prompt.trim() || selectedProviders.length === 0 || busy}
            className="rounded-xl bg-cyan-600 px-4 py-2 text-xs font-semibold text-white hover:bg-cyan-500 disabled:opacity-40 md:col-span-2"
          >
            发起 {selectedProviders.length} 路赛马
          </button>
        </div>
      </div>

      {arenas.map((arena) => (
        <div
          key={arena.id}
          className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <div className="text-sm font-semibold text-slate-100">{arena.title}</div>
              <div className="text-xs text-slate-400">
                状态: {arena.status}
                {arena.verifyCommand ? ` · 验收命令: ${arena.verifyCommand}` : ''}
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-3">
            {arena.contenders.map((c) => {
              const isWinner = arena.winnerContenderId === c.id;
              return (
                <div
                  key={c.id}
                  className={`flex flex-col gap-3 rounded-xl border p-3.5 ${
                    isWinner
                      ? 'border-emerald-500/60 bg-emerald-950/15'
                      : 'border-slate-800 bg-slate-950/60'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      {isWinner && <Trophy className="h-4 w-4 text-amber-400" />}
                      <span className="text-xs font-semibold text-slate-100">{c.label}</span>
                    </div>
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
                      {c.score ?? '-'} 分 · {c.durationMs}ms
                    </span>
                  </div>

                  {c.verifyExitCode !== null && (
                    <div
                      className={`rounded-lg px-2.5 py-1.5 font-mono text-[11px] ${
                        c.verifyExitCode === 0
                          ? 'bg-emerald-950/40 text-emerald-300'
                          : 'bg-rose-950/40 text-rose-300'
                      }`}
                    >
                      Verify exit={c.verifyExitCode}
                    </div>
                  )}

                  {c.error && (
                    <div className="rounded bg-rose-950/40 p-2 text-xs text-rose-300">{c.error}</div>
                  )}

                  <div className="max-h-72 overflow-y-auto">
                    <DiffReviewer diff={c.diff} comments={[]} readOnly />
                  </div>

                  {c.worktreeId && arena.status !== 'merged' && (
                    <button
                      onClick={async () => {
                        await api.mergeArena(arena.id, c.id);
                        await loadArenas(projectId);
                      }}
                      className="mt-auto inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      <GitMerge className="h-3.5 w-3.5" /> 采纳并 Squash Merge 此方案
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
};
