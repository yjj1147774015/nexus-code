import type {
  AccountSlot,
  ApprovalDecision,
  PendingApproval,
  PermissionMode,
  ProviderId,
  TokenUsage,
  TransportKind
} from '@nexuscode/contracts';
import type { AgentMcpInjection } from '@nexuscode/mcp-bridge';
import {
  applyChineseGatewayEnv,
  applyProxyEnv,
  hydrateGuiPath,
  mergePlatformEnv
} from '@nexuscode/platform';
import { mkdirSync } from 'node:fs';

export interface ProviderTurnRequest {
  threadId: string;
  turnId: string;
  providerId: ProviderId;
  slot: AccountSlot;
  model: string;
  prompt: string;
  cwd: string;
  permissionMode: PermissionMode;
  nativeSessionId: string | null;
  mcpInjection: AgentMcpInjection | null;
  runtimeDir: string;
  abortSignal: AbortSignal;
}

export interface ProviderTurnCallbacks {
  onThought(text: string): void;
  onDelta(text: string): void;
  onToolCall(call: {
    toolCallId: string;
    toolName: string;
    title: string;
    status: 'pending' | 'running' | 'completed' | 'failed';
    input?: unknown;
  }): void;
  onToolResult(res: {
    toolCallId: string;
    toolName: string;
    isError: boolean;
    output: string;
  }): void;
  onPermissionRequest(req: PendingApproval): Promise<{ decision: ApprovalDecision; note?: string }>;
  onUsage(usage: TokenUsage): void;
}

export interface ProviderTurnResult {
  finalText: string;
  thoughtText: string;
  usage: TokenUsage;
  nativeSessionId: string | null;
  transport: TransportKind;
}

export interface ProviderDriver {
  readonly supportedProviders: readonly ProviderId[];
  runTurn(req: ProviderTurnRequest, cb: ProviderTurnCallbacks): Promise<ProviderTurnResult>;
}

export function buildSlotProcessEnv(slot: AccountSlot): Record<string, string> {
  let env = hydrateGuiPath(process.env, process.platform);

  if (slot.homeDir?.trim() && slot.configDirEnvKey?.trim()) {
    mkdirSync(slot.homeDir.trim(), { recursive: true });
    env = mergePlatformEnv(env, { [slot.configDirEnvKey.trim()]: slot.homeDir.trim() });
  }

  env = applyProxyEnv(env, slot.proxyUrl);
  env = applyChineseGatewayEnv(env, {
    gatewayPreset: slot.gatewayPreset,
    apiBaseUrl: slot.apiBaseUrl,
    apiKey: slot.apiKey,
    modelOverride: slot.modelOverride
  });

  if (Object.keys(slot.envOverrides).length > 0) {
    env = mergePlatformEnv(env, slot.envOverrides);
  }
  return env;
}
