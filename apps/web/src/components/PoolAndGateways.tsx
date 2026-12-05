import React, { useState } from 'react';
import type {
  AccountSlot,
  ChineseGatewayId,
  ChineseGatewayPreset,
  FailoverPolicy,
  ProviderCatalogEntry,
  ProviderId
} from '@nexuscode/contracts';
import { Globe2, KeyRound, Plus, RefreshCw, RotateCcw, Shield, Trash2 } from 'lucide-react';
import { api } from '../api';

interface PoolAndGatewaysProps {
  slots: AccountSlot[];
  catalog: ProviderCatalogEntry[];
  gatewayPresets: ChineseGatewayPreset[];
  failoverPolicy: FailoverPolicy;
  onRefresh: () => void;
}

export const PoolAndGateways: React.FC<PoolAndGatewaysProps> = ({
  slots,
  catalog,
  gatewayPresets,
  failoverPolicy,
  onRefresh
}) => {
  const [providerId, setProviderId] = useState<ProviderId>('dsh');
  const [label, setLabel] = useState('');
  const [homeDir, setHomeDir] = useState('');
  const [proxyUrl, setProxyUrl] = useState('');
  const [gatewayPreset, setGatewayPreset] = useState<ChineseGatewayId | ''>('deepseek-official');
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [modelOverride, setModelOverride] = useState('');
  const [customCommand, setCustomCommand] = useState('');
  const [priority, setPriority] = useState(50);

  const [autoFailover, setAutoFailover] = useState(failoverPolicy.autoFailoverOn429);
  const [cooldownSeconds, setCooldownSeconds] = useState(failoverPolicy.defaultCooldownSeconds);

  const applyPreset = (presetId: ChineseGatewayId | '') => {
    setGatewayPreset(presetId);
    const p = gatewayPresets.find((x) => x.id === presetId);
    if (p) {
      setApiBaseUrl(p.anthropicBaseUrl || p.openaiBaseUrl || '');
      setModelOverride(p.recommendedModels[0] || '');
      if (!label) setLabel(`${p.nameZh} 槽位`);
    }
  };

  const handleCreateSlot = async () => {
    if (!label.trim()) return;
    const cat = catalog.find((c) => c.id === providerId);
    await api.createSlot({
      providerId,
      label: label.trim(),
      homeDir: homeDir.trim() || null,
      configDirEnvKey: cat?.configDirEnvKey ?? null,
      proxyUrl: proxyUrl.trim() || null,
      gatewayPreset: gatewayPreset || null,
      apiBaseUrl: apiBaseUrl.trim() || null,
      apiKey: apiKey.trim() || null,
      modelOverride: modelOverride.trim() || null,
      customCommand: customCommand.trim() || null,
      priority
    });
    setLabel('');
    setApiKey('');
    onRefresh();
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      {/* Add Slot & Chinese Gateway Configurator */}
      <div className="space-y-4 rounded-2xl border border-slate-800/80 bg-slate-900/50 p-4 lg:col-span-5">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <KeyRound className="h-4 w-4 text-cyan-400" /> 新增多号池槽位 / 国产模型网关
          </h2>
          <button
            onClick={async () => {
              await api.syncSlots();
              onRefresh();
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
          >
            <RefreshCw className="h-3.5 w-3.5" /> 扫描本机 Profiles
          </button>
        </div>

        <div className="space-y-2.5 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-slate-400">Agent Provider</label>
              <select
                value={providerId}
                onChange={(e) => setProviderId(e.target.value as ProviderId)}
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
              <label className="mb-1 block text-slate-400">国产网关一键预设</label>
              <select
                value={gatewayPreset}
                onChange={(e) => applyPreset(e.target.value as ChineseGatewayId | '')}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
              >
                <option value="">不使用网关预设（原生订阅）</option>
                {gatewayPresets.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.nameZh}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="槽位名称（如：Claude-HK节点01 / 百炼Qwen-Coder主力）"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
          />

          <div className="grid grid-cols-2 gap-2">
            <input
              value={homeDir}
              onChange={(e) => setHomeDir(e.target.value)}
              placeholder="隔离 HOME 目录（可选）"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              value={proxyUrl}
              onChange={(e) => setProxyUrl(e.target.value)}
              placeholder="独立代理 http://127.0.0.1:7897"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
          </div>

          <input
            value={apiBaseUrl}
            onChange={(e) => setApiBaseUrl(e.target.value)}
            placeholder="自定义 API Base URL（可选）"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="API Key / Auth Token（可选）"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              value={modelOverride}
              onChange={(e) => setModelOverride(e.target.value)}
              placeholder="默认模型覆盖（如 glm-4.6）"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <input
              value={customCommand}
              onChange={(e) => setCustomCommand(e.target.value)}
              placeholder="自定义命令路径（可选）"
              className="col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100"
            />
            <input
              type="number"
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
              placeholder="优先级"
              className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
          </div>

          <button
            onClick={handleCreateSlot}
            disabled={!label.trim()}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-cyan-600 py-2.5 font-semibold text-white hover:bg-cyan-500 disabled:opacity-40"
          >
            <Plus className="h-4 w-4" /> 添加隔离槽位
          </button>
        </div>

        {/* Failover Settings */}
        <div className="border-t border-slate-800 pt-4 text-xs">
          <div className="mb-2 flex items-center gap-1.5 font-semibold text-slate-200">
            <Shield className="h-4 w-4 text-emerald-400" /> 429 限流无感接棒策略
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-slate-300">
              <input
                type="checkbox"
                checked={autoFailover}
                onChange={(e) => setAutoFailover(e.target.checked)}
              />
              遇 429/Quota 自动热切号/降级
            </label>
            <input
              type="number"
              value={cooldownSeconds}
              onChange={(e) => setCooldownSeconds(Number(e.target.value))}
              className="w-20 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-slate-100"
            />
            <span className="text-slate-400">秒冷却</span>
            <button
              onClick={async () => {
                await api.saveFailoverPolicy({
                  ...failoverPolicy,
                  autoFailoverOn429: autoFailover,
                  defaultCooldownSeconds: cooldownSeconds
                });
                onRefresh();
              }}
              className="ml-auto rounded-lg bg-slate-800 px-3 py-1 text-slate-200 hover:bg-slate-700"
            >
              保存策略
            </button>
          </div>
        </div>
      </div>

      {/* Slots Grid */}
      <div className="space-y-3 lg:col-span-7">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {slots.map((s) => (
            <div
              key={s.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-800/80 bg-slate-900/50 p-3.5 text-xs"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-100">{s.label}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] ${
                      s.health === 'healthy'
                        ? 'bg-emerald-950/60 text-emerald-300'
                        : 'bg-amber-950/60 text-amber-300'
                    }`}
                  >
                    {s.health}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-400">
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-cyan-300">
                    {s.providerId}
                  </span>
                  <span>优先级 {s.priority}</span>
                  <span>轮次 {s.totalTurns}</span>
                </div>
                {s.homeDir && (
                  <div className="mt-1.5 truncate font-mono text-[11px] text-slate-400">
                    HOME: {s.homeDir}
                  </div>
                )}
                {s.proxyUrl && (
                  <div className="mt-0.5 flex items-center gap-1 truncate font-mono text-[11px] text-purple-300">
                    <Globe2 className="h-3 w-3" /> {s.proxyUrl}
                  </div>
                )}
                {s.gatewayPreset && (
                  <div className="mt-0.5 font-mono text-[11px] text-amber-300">
                    网关: {s.gatewayPreset} {s.modelOverride ? `(${s.modelOverride})` : ''}
                  </div>
                )}
              </div>

              <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-800/70 pt-2">
                {s.health !== 'healthy' && (
                  <button
                    onClick={async () => {
                      await api.resetSlot(s.id);
                      onRefresh();
                    }}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-emerald-300 hover:bg-slate-800"
                  >
                    <RotateCcw className="h-3 w-3" /> 恢复健康
                  </button>
                )}
                <button
                  onClick={async () => {
                    await api.deleteSlot(s.id);
                    onRefresh();
                  }}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] text-slate-400 hover:text-rose-400"
                >
                  <Trash2 className="h-3 w-3" /> 删除
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
