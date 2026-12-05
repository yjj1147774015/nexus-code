import React, { useEffect, useState } from 'react';
import type { ProviderDiscoveryResult } from '@nexuscode/contracts';
import { Activity, Brain, CheckCircle2, Copy, Search, Smartphone, XCircle } from 'lucide-react';
import { api } from '../api';

interface RemoteAndDoctorProps {
  providers: ProviderDiscoveryResult[];
  nexusHome: string;
  platform: string;
  arch: string;
  agentMemoryOnline: boolean;
  onRefresh: () => void;
}

export const RemoteAndDoctor: React.FC<RemoteAndDoctorProps> = ({
  providers,
  nexusHome,
  platform,
  arch,
  agentMemoryOnline,
  onRefresh
}) => {
  const [pairing, setPairing] = useState<{
    localUrl: string;
    remoteUrls: string[];
    authToken: string;
    requireAuth: boolean;
  } | null>(null);
  const [memQuery, setMemQuery] = useState('');
  const [memContent, setMemContent] = useState('');
  const [memResults, setMemResults] = useState<
    Array<{ id: string; content: string; source: string; createdAt: string }>
  >([]);

  useEffect(() => {
    void api.getPairing().then(setPairing).catch(() => {});
  }, []);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Left: Mobile Remote & AgentMemory */}
      <div className="space-y-4 lg:col-span-5">
        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 text-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Smartphone className="h-4 w-4 text-cyan-400" /> 跨端手机远程遥控 / 随身审批
          </div>
          <p className="mt-1.5 text-slate-400">
            在同一局域网或 Tailscale 下用手机浏览器打开下方配对链接，即可随时查看 Diff 进度并审批高危命令（使用{' '}
            <code className="text-cyan-300">nexus pair</code> 可开启外网安全 Token 鉴权）。
          </p>
          {pairing && (
            <div className="mt-3 space-y-2">
              <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-[11px]">
                <span className="truncate text-cyan-300">{pairing.localUrl}</span>
                <button
                  onClick={() => navigator.clipboard.writeText(pairing.localUrl)}
                  className="ml-2 text-slate-400 hover:text-white"
                >
                  <Copy className="h-3.5 w-3.5" />
                </button>
              </div>
              {pairing.remoteUrls.map((u) => (
                <div
                  key={u}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-[11px]"
                >
                  <span className="truncate text-emerald-300">{u}</span>
                  <button
                    onClick={() => navigator.clipboard.writeText(u)}
                    className="ml-2 text-slate-400 hover:text-white"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Brain className="h-4 w-4 text-purple-400" /> 跨智能体共享记忆 (AgentMemory MCP)
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] ${
                agentMemoryOnline
                  ? 'bg-emerald-950/60 text-emerald-300'
                  : 'bg-slate-800 text-slate-300'
              }`}
            >
              {agentMemoryOnline ? '3111 在线' : 'SQLite 本地兜底'}
            </span>
          </div>

          <div className="mt-3 flex gap-2">
            <input
              value={memQuery}
              onChange={(e) => setMemQuery(e.target.value)}
              placeholder="检索各 Agent 沉淀的架构决策/踩坑经验..."
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
            <button
              onClick={async () => {
                if (!memQuery.trim()) return;
                const res = await api.searchMemory(memQuery.trim());
                setMemResults(res.records);
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-purple-600 px-3 py-2 font-medium text-white hover:bg-purple-500"
            >
              <Search className="h-3.5 w-3.5" /> 检索
            </button>
          </div>

          <div className="mt-2 flex gap-2">
            <input
              value={memContent}
              onChange={(e) => setMemContent(e.target.value)}
              placeholder="写入一条跨 Agent 共享规则或经验..."
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
            <button
              onClick={async () => {
                if (!memContent.trim()) return;
                await api.saveMemory(memContent.trim(), ['nexuscode']);
                setMemContent('');
                const res = await api.searchMemory(memQuery.trim() || 'nexuscode');
                setMemResults(res.records);
              }}
              className="rounded-lg bg-slate-800 px-3 py-2 text-slate-200 hover:bg-slate-700"
            >
              存入
            </button>
          </div>

          {memResults.length > 0 && (
            <div className="mt-3 max-h-48 space-y-1.5 overflow-y-auto">
              {memResults.map((r) => (
                <div key={r.id} className="rounded-lg border border-slate-800 bg-slate-950 p-2">
                  <div className="text-[10px] text-slate-500">{r.source}</div>
                  <div className="mt-0.5 text-slate-200">{r.content}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right: CLI Doctor Matrix */}
      <div className="rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 lg:col-span-7">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Activity className="h-4 w-4 text-emerald-400" /> 环境体检中心 (Nexus Doctor)
            </h2>
            <div className="mt-0.5 font-mono text-[11px] text-slate-400">
              {platform}/{arch} · NEXUS_HOME: {nexusHome}
            </div>
          </div>
          <button
            onClick={onRefresh}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
          >
            重新扫描本机 CLI
          </button>
        </div>

        <div className="space-y-2">
          {providers.map((p) => (
            <div
              key={p.providerId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs"
            >
              <div className="flex items-center gap-2.5">
                {p.installed ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                ) : (
                  <XCircle className="h-4 w-4 shrink-0 text-slate-600" />
                )}
                <div>
                  <div className="font-medium text-slate-100">
                    {p.region === 'china' ? '🇨🇳 ' : p.region === 'overseas' ? '🌐 ' : '⚙️ '}
                    {p.displayNameZh}{' '}
                    <span className="ml-1 font-mono text-[11px] text-cyan-300">
                      [{p.transport}]
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-slate-400">
                    {p.executablePath || '未检测到可执行文件（可在号池中配置自定义路径）'}
                  </div>
                </div>
              </div>
              <div className="text-right font-mono text-[11px]">
                {p.version && <div className="text-emerald-300">{p.version}</div>}
                {p.discoveredProfiles.length > 0 && (
                  <div className="text-slate-400">{p.discoveredProfiles.length} 个本机 Profile</div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
