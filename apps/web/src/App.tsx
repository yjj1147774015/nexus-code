import React, { useEffect, useState } from 'react';
import type { ArenaRun, PipelineRun, UnifiedAgentEvent } from '@nexuscode/contracts';
import {
  Activity,
  Cpu,
  KeyRound,
  MessageSquareCode,
  Network,
  Swords
} from 'lucide-react';
import { api, connectWs, type OverviewResponse } from './api';
import { ArenaWorkspace } from './components/ArenaWorkspace';
import { PipelineWorkspace } from './components/PipelineWorkspace';
import { PoolAndGateways } from './components/PoolAndGateways';
import { RemoteAndDoctor } from './components/RemoteAndDoctor';
import { ThreadWorkspace } from './components/ThreadWorkspace';

type TabKey = 'threads' | 'pipelines' | 'arena' | 'pool' | 'doctor';

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabKey>('threads');
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [liveEvents, setLiveEvents] = useState<UnifiedAgentEvent[]>([]);
  const [livePipelines, setLivePipelines] = useState<PipelineRun[]>([]);
  const [liveArenas, setLiveArenas] = useState<ArenaRun[]>([]);

  const refreshOverview = async () => {
    const data = await api.getOverview();
    setOverview(data);
  };

  useEffect(() => {
    void refreshOverview();
    const disconnect = connectWs((msg) => {
      if (msg.type === 'event') {
        setLiveEvents((prev) => [...prev.slice(-150), msg.event]);
      } else if (msg.type === 'pipeline.updated') {
        setLivePipelines((prev) => [...prev.slice(-20), msg.pipeline]);
      } else if (msg.type === 'arena.updated') {
        setLiveArenas((prev) => [...prev.slice(-20), msg.arena]);
      }
    });
    return disconnect;
  }, []);

  const navItems: Array<{ key: TabKey; label: string; icon: React.ReactNode }> = [
    { key: 'threads', label: '协同对话台', icon: <MessageSquareCode className="h-4 w-4" /> },
    { key: 'pipelines', label: '流水线编排', icon: <Network className="h-4 w-4" /> },
    { key: 'arena', label: 'Worktree 赛马', icon: <Swords className="h-4 w-4" /> },
    { key: 'pool', label: '号池与国产网关', icon: <KeyRound className="h-4 w-4" /> },
    { key: 'doctor', label: '遥控与体检', icon: <Activity className="h-4 w-4" /> }
  ];

  const installedCount = overview?.providers.filter((p) => p.installed).length ?? 0;

  return (
    <div className="flex min-h-screen flex-col bg-[#090d16] text-slate-100">
      {/* Top Studio Header */}
      <header className="app-drag sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/90 bg-[#090d16]/90 px-4 py-2.5 backdrop-blur-md">
        <div className="app-no-drag flex items-center gap-3 pl-16 sm:pl-0">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 shadow-lg shadow-cyan-500/20">
            <Cpu className="h-4 w-4 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2 text-sm font-bold tracking-tight text-white">
              <span>NexusCode</span>
              <span className="rounded-full border border-cyan-500/30 bg-cyan-950/50 px-2 py-0.5 text-[10px] font-medium text-cyan-300">
                v1.0.0
              </span>
            </div>
            <div className="text-[11px] text-slate-400">
              Codex · Claude · AGY · DSH · Kimi · Qwen · CodeBuddy · GLM
            </div>
          </div>
        </div>

        <nav className="app-no-drag flex flex-wrap items-center gap-1">
          {navItems.map((item) => (
            <button
              key={item.key}
              onClick={() => setTab(item.key)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition ${
                tab === item.key
                  ? 'bg-cyan-600 text-white shadow-sm shadow-cyan-500/30'
                  : 'text-slate-300 hover:bg-slate-800/80'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </nav>

        <div className="app-no-drag hidden items-center gap-2 text-[11px] text-slate-400 xl:flex">
          <span className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1">
            就绪引擎: <strong className="text-emerald-400">{installedCount}</strong>
          </span>
          <span className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1">
            号池槽位: <strong className="text-cyan-300">{overview?.slots.length ?? 0}</strong>
          </span>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1680px] flex-1 p-4">
        {!overview ? (
          <div className="flex h-64 items-center justify-center text-sm text-slate-400">
            正在连接 NexusCode 编排内核...
          </div>
        ) : (
          <>
            {tab === 'threads' && (
              <ThreadWorkspace
                projects={overview.projects}
                slots={overview.slots}
                catalog={overview.catalog}
                liveEvents={liveEvents}
                onRefreshOverview={refreshOverview}
              />
            )}
            {tab === 'pipelines' && (
              <PipelineWorkspace
                projects={overview.projects}
                catalog={overview.catalog}
                livePipelines={livePipelines}
              />
            )}
            {tab === 'arena' && (
              <ArenaWorkspace
                projects={overview.projects}
                catalog={overview.catalog}
                liveArenas={liveArenas}
              />
            )}
            {tab === 'pool' && (
              <PoolAndGateways
                slots={overview.slots}
                catalog={overview.catalog}
                gatewayPresets={overview.gatewayPresets}
                failoverPolicy={overview.failoverPolicy}
                onRefresh={refreshOverview}
              />
            )}
            {tab === 'doctor' && (
              <RemoteAndDoctor
                providers={overview.providers}
                nexusHome={overview.nexusHome}
                platform={overview.platform}
                arch={overview.arch}
                agentMemoryOnline={overview.agentMemoryOnline}
                onRefresh={refreshOverview}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
};
