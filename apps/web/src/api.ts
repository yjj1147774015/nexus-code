import type {
  AccountSlot,
  ArenaRun,
  BlackboardEntry,
  Checkpoint,
  ChineseGatewayPreset,
  CreateArenaInput,
  CreateSlotInput,
  FailoverPolicy,
  FileLock,
  LineReviewComment,
  PermissionMode,
  PipelineDefinition,
  PipelineRun,
  Project,
  ProviderCatalogEntry,
  ProviderDiscoveryResult,
  ProviderId,
  ServerToClientMessage,
  Thread,
  TurnRecord,
  UnifiedAgentEvent,
  UpdateSlotInput,
  WorktreeDiffSnapshot
} from '@nexuscode/contracts';

declare global {
  interface Window {
    nexusDesktop?: {
      platform: string;
      arch: string;
      pickDirectory: () => Promise<string | null>;
      openExternal: (url: string) => Promise<void>;
      restartDaemon: () => Promise<void>;
    };
  }
}

export interface OverviewResponse {
  version: string;
  nexusHome: string;
  platform: string;
  arch: string;
  agentMemoryOnline: boolean;
  providers: ProviderDiscoveryResult[];
  catalog: ProviderCatalogEntry[];
  gatewayPresets: ChineseGatewayPreset[];
  slots: AccountSlot[];
  projects: Project[];
  failoverPolicy: FailoverPolicy;
}

export function getStoredToken(): string {
  const params = new URLSearchParams(window.location.search);
  const urlToken = params.get('token');
  if (urlToken) {
    localStorage.setItem('nexus_auth_token', urlToken);
    return urlToken;
  }
  return localStorage.getItem('nexus_auth_token') || '';
}

async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((init.headers as Record<string, string>) || {})
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(path, { ...init, headers });
  const data = (await res.json()) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

export const api = {
  getOverview: () => apiFetch<OverviewResponse>('/api/overview'),
  discoverProviders: () => apiFetch<{ providers: ProviderDiscoveryResult[] }>('/api/providers/discover'),
  getPairing: () =>
    apiFetch<{
      host: string;
      port: number;
      requireAuth: boolean;
      authToken: string;
      localUrl: string;
      remoteUrls: string[];
    }>('/api/pairing'),
  listProjects: () => apiFetch<{ projects: Project[] }>('/api/projects'),
  addProject: (repoPath: string, name?: string) =>
    apiFetch<{ project: Project }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ repoPath, name })
    }),
  listThreads: (projectId?: string) =>
    apiFetch<{ threads: Thread[] }>(
      projectId ? `/api/threads?projectId=${encodeURIComponent(projectId)}` : '/api/threads'
    ),
  createThread: (input: {
    projectId: string;
    title: string;
    providerId: ProviderId;
    slotId?: string | null;
    model?: string | null;
    permissionMode?: PermissionMode;
    useWorktree?: boolean;
  }) =>
    apiFetch<{ thread: Thread }>('/api/threads', {
      method: 'POST',
      body: JSON.stringify(input)
    }),
  getThreadDetail: (threadId: string) =>
    apiFetch<{
      thread: Thread;
      turns: TurnRecord[];
      events: UnifiedAgentEvent[];
      checkpoints: Checkpoint[];
    }>(`/api/threads/${encodeURIComponent(threadId)}`),
  sendTurn: (
    threadId: string,
    input: {
      prompt: string;
      providerId?: ProviderId;
      slotId?: string | null;
      model?: string | null;
      permissionMode?: PermissionMode;
      reviewComments?: LineReviewComment[];
      wait?: boolean;
    }
  ) =>
    apiFetch<{ accepted?: boolean; turn?: TurnRecord }>(
      `/api/threads/${encodeURIComponent(threadId)}/turns`,
      { method: 'POST', body: JSON.stringify(input) }
    ),
  cancelThread: (threadId: string) =>
    apiFetch<{ cancelled: boolean }>(`/api/threads/${encodeURIComponent(threadId)}/cancel`, {
      method: 'POST'
    }),
  getThreadDiff: (threadId: string) =>
    apiFetch<{ diff: WorktreeDiffSnapshot | null }>(
      `/api/threads/${encodeURIComponent(threadId)}/diff`
    ),
  createCheckpoint: (threadId: string, label: string) =>
    apiFetch<{ checkpoint: Checkpoint }>(
      `/api/threads/${encodeURIComponent(threadId)}/checkpoint`,
      { method: 'POST', body: JSON.stringify({ label }) }
    ),
  rollbackCheckpoint: (threadId: string, checkpointId: string) =>
    apiFetch<{ rolledBackTo: Checkpoint }>(
      `/api/threads/${encodeURIComponent(threadId)}/rollback`,
      { method: 'POST', body: JSON.stringify({ checkpointId }) }
    ),
  mergeThread: (threadId: string, commitMessage?: string) =>
    apiFetch<{ mergedCommitSha: string; targetBranch: string }>(
      `/api/threads/${encodeURIComponent(threadId)}/merge`,
      { method: 'POST', body: JSON.stringify({ commitMessage }) }
    ),
  respondApproval: (
    requestId: string,
    decision: 'allow_once' | 'allow_always' | 'reject',
    note?: string
  ) =>
    apiFetch<{ resolved: boolean }>(`/api/approvals/${encodeURIComponent(requestId)}`, {
      method: 'POST',
      body: JSON.stringify({ decision, note })
    }),
  syncSlots: () => apiFetch<{ added: AccountSlot[]; slots: AccountSlot[] }>('/api/slots/sync', { method: 'POST' }),
  createSlot: (input: CreateSlotInput) =>
    apiFetch<{ slot: AccountSlot }>('/api/slots', { method: 'POST', body: JSON.stringify(input) }),
  updateSlot: (id: string, patch: UpdateSlotInput) =>
    apiFetch<{ slot: AccountSlot }>(`/api/slots/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    }),
  deleteSlot: (id: string) =>
    apiFetch<{ deleted: boolean }>(`/api/slots/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  resetSlot: (id: string) =>
    apiFetch<{ slot: AccountSlot }>(`/api/slots/${encodeURIComponent(id)}/reset`, { method: 'POST' }),
  saveFailoverPolicy: (policy: FailoverPolicy) =>
    apiFetch<{ policy: FailoverPolicy }>('/api/settings/failover', {
      method: 'PUT',
      body: JSON.stringify(policy)
    }),
  listPipelines: (projectId?: string) =>
    apiFetch<{ pipelines: PipelineRun[] }>(
      projectId ? `/api/pipelines?projectId=${encodeURIComponent(projectId)}` : '/api/pipelines'
    ),
  startPipeline: (def: PipelineDefinition) =>
    apiFetch<{ pipeline: PipelineRun }>('/api/pipelines', {
      method: 'POST',
      body: JSON.stringify(def)
    }),
  listArenas: (projectId?: string) =>
    apiFetch<{ arenas: ArenaRun[] }>(
      projectId ? `/api/arenas?projectId=${encodeURIComponent(projectId)}` : '/api/arenas'
    ),
  startArena: (input: CreateArenaInput) =>
    apiFetch<{ arena: ArenaRun }>('/api/arenas', { method: 'POST', body: JSON.stringify(input) }),
  mergeArena: (arenaId: string, contenderId?: string) =>
    apiFetch<{ arena: ArenaRun }>(`/api/arenas/${encodeURIComponent(arenaId)}/merge`, {
      method: 'POST',
      body: JSON.stringify({ contenderId })
    }),
  getBlackboard: (projectId: string) =>
    apiFetch<{ entries: BlackboardEntry[]; locks: FileLock[] }>(
      `/api/blackboard/${encodeURIComponent(projectId)}`
    ),
  postBlackboard: (
    projectId: string,
    input: { key: string; value: string; kind: BlackboardEntry['kind']; author?: string }
  ) =>
    apiFetch<{ entry: BlackboardEntry }>(`/api/blackboard/${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify(input)
    }),
  searchMemory: (query: string) =>
    apiFetch<{ records: Array<{ id: string; content: string; concepts: string[]; source: string; createdAt: string }> }>(
      '/api/memory/search',
      { method: 'POST', body: JSON.stringify({ query }) }
    ),
  saveMemory: (content: string, concepts: string[], project?: string) =>
    apiFetch<{ record: { id: string; content: string; source: string } }>('/api/memory/save', {
      method: 'POST',
      body: JSON.stringify({ content, concepts, project })
    })
};

export function connectWs(onMessage: (msg: ServerToClientMessage) => void): () => void {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const token = getStoredToken();
  const qs = token ? `?token=${encodeURIComponent(token)}` : '';
  const ws = new WebSocket(`${proto}//${window.location.host}/ws${qs}`);

  ws.onopen = () => {
    ws.send(JSON.stringify({ type: 'subscribe' }));
  };
  ws.onmessage = (ev) => {
    try {
      const parsed = JSON.parse(String(ev.data)) as ServerToClientMessage;
      onMessage(parsed);
    } catch {
      // ignore malformed frame
    }
  };
  return () => {
    ws.close();
  };
}
