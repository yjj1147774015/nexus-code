import {
  type AccountSlot,
  type ArenaRun,
  type BlackboardEntry,
  type Checkpoint,
  type CreateSlotInput,
  type FailoverPolicy,
  FailoverPolicySchema,
  type FileLock,
  type PermissionMode,
  type PipelineRun,
  type Project,
  type ProviderId,
  type Thread,
  type TurnRecord,
  type UnifiedAgentEvent,
  type UpdateSlotInput,
  type Worktree
} from '@nexuscode/contracts';
import type { BlackboardStoreBackend, LocalMemoryFallback, MemoryRecord } from '@nexuscode/mcp-bridge';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

function nowIso(): string {
  return new Date().toISOString();
}

export class NexusDatabase implements BlackboardStoreBackend, LocalMemoryFallback {
  public readonly db: DatabaseSync;
  private eventSeqCounter = 0;

  constructor(public readonly dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.migrate();
    const row = this.db
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM events')
      .get() as { max_seq: number } | undefined;
    this.eventSeqCounter = row?.max_seq ?? 0;
  }

  close(): void {
    this.db.close();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        repo_path TEXT NOT NULL UNIQUE,
        default_branch TEXT NOT NULL,
        is_git_repo INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS account_slots (
        id TEXT PRIMARY KEY,
        provider_id TEXT NOT NULL,
        label TEXT NOT NULL,
        home_dir TEXT,
        config_dir_env_key TEXT,
        proxy_url TEXT,
        api_base_url TEXT,
        api_key TEXT,
        gateway_preset TEXT,
        env_overrides_json TEXT NOT NULL,
        model_override TEXT,
        custom_command TEXT,
        custom_args_json TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 100,
        enabled INTEGER NOT NULL DEFAULT 1,
        health TEXT NOT NULL DEFAULT 'healthy',
        cooldown_until TEXT,
        last_error TEXT,
        total_turns INTEGER NOT NULL DEFAULT 0,
        total_tokens INTEGER NOT NULL DEFAULT 0,
        discovered_from TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS worktrees (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        slug TEXT NOT NULL,
        branch TEXT NOT NULL,
        base_ref TEXT NOT NULL,
        path TEXT NOT NULL,
        owner_type TEXT NOT NULL,
        owner_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS checkpoints (
        id TEXT PRIMARY KEY,
        worktree_id TEXT NOT NULL,
        thread_id TEXT,
        turn_id TEXT,
        commit_sha TEXT NOT NULL,
        label TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS threads (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        slot_id TEXT,
        model TEXT,
        permission_mode TEXT NOT NULL,
        worktree_id TEXT,
        native_sessions_json TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'idle',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS turns (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        slot_id TEXT NOT NULL,
        model TEXT NOT NULL,
        user_prompt TEXT NOT NULL,
        assistant_text TEXT NOT NULL DEFAULT '',
        thought_text TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'running',
        usage_json TEXT NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        created_at TEXT NOT NULL,
        completed_at TEXT
      );

      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY,
        id TEXT NOT NULL UNIQUE,
        thread_id TEXT NOT NULL,
        turn_id TEXT NOT NULL,
        type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        timestamp TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_events_thread_seq ON events(thread_id, seq);

      CREATE TABLE IF NOT EXISTS pipelines (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS arenas (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS blackboard (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        author TEXT NOT NULL,
        kind TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(project_id, key)
      );

      CREATE TABLE IF NOT EXISTS file_locks (
        project_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        holder_task_id TEXT NOT NULL,
        holder_agent TEXT NOT NULL,
        acquired_at TEXT NOT NULL,
        PRIMARY KEY(project_id, file_path)
      );

      CREATE TABLE IF NOT EXISTS local_memories (
        id TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        concepts_json TEXT NOT NULL,
        project TEXT,
        created_at TEXT NOT NULL
      );
    `);
  }

  nextEventSeq(): number {
    this.eventSeqCounter += 1;
    return this.eventSeqCounter;
  }

  // --- Settings / Failover Policy ---
  getFailoverPolicy(): FailoverPolicy {
    const row = this.db
      .prepare('SELECT value_json FROM settings WHERE key = ?')
      .get('failover_policy') as { value_json: string } | undefined;
    if (!row) {
      return FailoverPolicySchema.parse({});
    }
    try {
      return FailoverPolicySchema.parse(JSON.parse(row.value_json));
    } catch {
      return FailoverPolicySchema.parse({});
    }
  }

  saveFailoverPolicy(policy: FailoverPolicy): FailoverPolicy {
    const validated = FailoverPolicySchema.parse(policy);
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
      )
      .run('failover_policy', JSON.stringify(validated), nowIso());
    return validated;
  }

  // --- Projects ---
  listProjects(): Project[] {
    const rows = this.db
      .prepare('SELECT * FROM projects ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      repoPath: String(r.repo_path),
      defaultBranch: String(r.default_branch),
      isGitRepo: Boolean(r.is_git_repo),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    }));
  }

  getProject(id: string): Project | null {
    const r = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      name: String(r.name),
      repoPath: String(r.repo_path),
      defaultBranch: String(r.default_branch),
      isGitRepo: Boolean(r.is_git_repo),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }

  upsertProject(input: {
    name: string;
    repoPath: string;
    defaultBranch: string;
    isGitRepo: boolean;
  }): Project {
    const existing = this.db
      .prepare('SELECT * FROM projects WHERE repo_path = ?')
      .get(input.repoPath) as Record<string, unknown> | undefined;
    const now = nowIso();
    if (existing) {
      this.db
        .prepare(
          'UPDATE projects SET name = ?, default_branch = ?, is_git_repo = ?, updated_at = ? WHERE id = ?'
        )
        .run(
          input.name,
          input.defaultBranch,
          input.isGitRepo ? 1 : 0,
          now,
          String(existing.id)
        );
      return this.getProject(String(existing.id))!;
    }
    const id = `proj_${randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        `INSERT INTO projects (id, name, repo_path, default_branch, is_git_repo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.name, input.repoPath, input.defaultBranch, input.isGitRepo ? 1 : 0, now, now);
    return this.getProject(id)!;
  }

  // --- Account Slots ---
  private mapSlotRow(r: Record<string, unknown>): AccountSlot {
    return {
      id: String(r.id),
      providerId: String(r.provider_id) as ProviderId,
      label: String(r.label),
      homeDir: r.home_dir ? String(r.home_dir) : null,
      configDirEnvKey: r.config_dir_env_key ? String(r.config_dir_env_key) : null,
      proxyUrl: r.proxy_url ? String(r.proxy_url) : null,
      apiBaseUrl: r.api_base_url ? String(r.api_base_url) : null,
      apiKey: r.api_key ? String(r.api_key) : null,
      gatewayPreset: (r.gateway_preset ? String(r.gateway_preset) : null) as AccountSlot['gatewayPreset'],
      envOverrides: JSON.parse(String(r.env_overrides_json || '{}')) as Record<string, string>,
      modelOverride: r.model_override ? String(r.model_override) : null,
      customCommand: r.custom_command ? String(r.custom_command) : null,
      customArgs: JSON.parse(String(r.custom_args_json || '[]')) as string[],
      priority: Number(r.priority),
      enabled: Boolean(r.enabled),
      health: String(r.health) as AccountSlot['health'],
      cooldownUntil: r.cooldown_until ? String(r.cooldown_until) : null,
      lastError: r.last_error ? String(r.last_error) : null,
      totalTurns: Number(r.total_turns),
      totalTokens: Number(r.total_tokens),
      discoveredFrom: r.discovered_from ? String(r.discovered_from) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }

  listSlots(providerId?: ProviderId): AccountSlot[] {
    const rows = (
      providerId
        ? this.db
            .prepare('SELECT * FROM account_slots WHERE provider_id = ? ORDER BY priority ASC, created_at ASC')
            .all(providerId)
        : this.db
            .prepare('SELECT * FROM account_slots ORDER BY provider_id ASC, priority ASC, created_at ASC')
            .all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapSlotRow(r));
  }

  getSlot(id: string): AccountSlot | null {
    const r = this.db.prepare('SELECT * FROM account_slots WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return r ? this.mapSlotRow(r) : null;
  }

  createSlot(input: CreateSlotInput, discoveredFrom: string | null = null): AccountSlot {
    const id = `slot_${input.providerId}_${randomUUID().slice(0, 8)}`;
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO account_slots (
          id, provider_id, label, home_dir, config_dir_env_key, proxy_url,
          api_base_url, api_key, gateway_preset, env_overrides_json, model_override,
          custom_command, custom_args_json, priority, enabled, health,
          cooldown_until, last_error, total_turns, total_tokens, discovered_from, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'healthy', NULL, NULL, 0, 0, ?, ?, ?)`
      )
      .run(
        id,
        input.providerId,
        input.label,
        input.homeDir ?? null,
        input.configDirEnvKey ?? null,
        input.proxyUrl ?? null,
        input.apiBaseUrl ?? null,
        input.apiKey ?? null,
        input.gatewayPreset ?? null,
        JSON.stringify(input.envOverrides ?? {}),
        input.modelOverride ?? null,
        input.customCommand ?? null,
        JSON.stringify(input.customArgs ?? []),
        input.priority ?? 100,
        input.enabled === false ? 0 : 1,
        discoveredFrom,
        now,
        now
      );
    return this.getSlot(id)!;
  }

  updateSlot(id: string, patch: UpdateSlotInput): AccountSlot | null {
    const existing = this.getSlot(id);
    if (!existing) return null;
    const now = nowIso();
    this.db
      .prepare(
        `UPDATE account_slots SET
          label = ?, home_dir = ?, config_dir_env_key = ?, proxy_url = ?,
          api_base_url = ?, api_key = ?, gateway_preset = ?, env_overrides_json = ?,
          model_override = ?, custom_command = ?, custom_args_json = ?,
          priority = ?, enabled = ?, health = ?, cooldown_until = ?, last_error = ?, updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.label ?? existing.label,
        patch.homeDir !== undefined ? patch.homeDir : existing.homeDir,
        patch.configDirEnvKey !== undefined ? patch.configDirEnvKey : existing.configDirEnvKey,
        patch.proxyUrl !== undefined ? patch.proxyUrl : existing.proxyUrl,
        patch.apiBaseUrl !== undefined ? patch.apiBaseUrl : existing.apiBaseUrl,
        patch.apiKey !== undefined ? patch.apiKey : existing.apiKey,
        patch.gatewayPreset !== undefined ? patch.gatewayPreset : existing.gatewayPreset,
        JSON.stringify(patch.envOverrides ?? existing.envOverrides),
        patch.modelOverride !== undefined ? patch.modelOverride : existing.modelOverride,
        patch.customCommand !== undefined ? patch.customCommand : existing.customCommand,
        JSON.stringify(patch.customArgs ?? existing.customArgs),
        patch.priority ?? existing.priority,
        patch.enabled !== undefined ? (patch.enabled ? 1 : 0) : existing.enabled ? 1 : 0,
        patch.health ?? existing.health,
        patch.cooldownUntil !== undefined ? patch.cooldownUntil : existing.cooldownUntil,
        patch.lastError !== undefined ? patch.lastError : existing.lastError,
        now,
        id
      );
    return this.getSlot(id);
  }

  deleteSlot(id: string): boolean {
    const res = this.db.prepare('DELETE FROM account_slots WHERE id = ?').run(id);
    return res.changes > 0;
  }

  incrementSlotUsage(id: string, tokensDelta: number): void {
    this.db
      .prepare(
        'UPDATE account_slots SET total_turns = total_turns + 1, total_tokens = total_tokens + ?, updated_at = ? WHERE id = ?'
      )
      .run(tokensDelta, nowIso(), id);
  }

  // --- Worktrees & Checkpoints ---
  insertWorktree(wt: Worktree): void {
    this.db
      .prepare(
        `INSERT INTO worktrees (id, project_id, slug, branch, base_ref, path, owner_type, owner_id, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        wt.id,
        wt.projectId,
        wt.slug,
        wt.branch,
        wt.baseRef,
        wt.path,
        wt.ownerType,
        wt.ownerId,
        wt.status,
        wt.createdAt
      );
  }

  getWorktree(id: string): Worktree | null {
    const r = this.db.prepare('SELECT * FROM worktrees WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      slug: String(r.slug),
      branch: String(r.branch),
      baseRef: String(r.base_ref),
      path: String(r.path),
      ownerType: String(r.owner_type) as Worktree['ownerType'],
      ownerId: String(r.owner_id),
      status: String(r.status) as Worktree['status'],
      createdAt: String(r.created_at)
    };
  }

  updateWorktreeStatus(id: string, status: Worktree['status']): void {
    this.db.prepare('UPDATE worktrees SET status = ? WHERE id = ?').run(status, id);
  }

  listWorktrees(projectId?: string): Worktree[] {
    const rows = (
      projectId
        ? this.db.prepare('SELECT * FROM worktrees WHERE project_id = ? ORDER BY created_at DESC').all(projectId)
        : this.db.prepare('SELECT * FROM worktrees ORDER BY created_at DESC').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      slug: String(r.slug),
      branch: String(r.branch),
      baseRef: String(r.base_ref),
      path: String(r.path),
      ownerType: String(r.owner_type) as Worktree['ownerType'],
      ownerId: String(r.owner_id),
      status: String(r.status) as Worktree['status'],
      createdAt: String(r.created_at)
    }));
  }

  insertCheckpoint(cp: Checkpoint): void {
    this.db
      .prepare(
        `INSERT INTO checkpoints (id, worktree_id, thread_id, turn_id, commit_sha, label, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(cp.id, cp.worktreeId, cp.threadId, cp.turnId, cp.commitSha, cp.label, cp.createdAt);
  }

  listCheckpoints(worktreeId: string): Checkpoint[] {
    const rows = this.db
      .prepare('SELECT * FROM checkpoints WHERE worktree_id = ? ORDER BY created_at DESC')
      .all(worktreeId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      worktreeId: String(r.worktree_id),
      threadId: r.thread_id ? String(r.thread_id) : null,
      turnId: r.turn_id ? String(r.turn_id) : null,
      commitSha: String(r.commit_sha),
      label: String(r.label),
      createdAt: String(r.created_at)
    }));
  }

  getCheckpoint(id: string): Checkpoint | null {
    const r = this.db.prepare('SELECT * FROM checkpoints WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!r) return null;
    return {
      id: String(r.id),
      worktreeId: String(r.worktree_id),
      threadId: r.thread_id ? String(r.thread_id) : null,
      turnId: r.turn_id ? String(r.turn_id) : null,
      commitSha: String(r.commit_sha),
      label: String(r.label),
      createdAt: String(r.created_at)
    };
  }

  // --- Threads, Turns, Events ---
  private mapThreadRow(r: Record<string, unknown>): Thread {
    return {
      id: String(r.id),
      projectId: String(r.project_id),
      title: String(r.title),
      providerId: String(r.provider_id) as ProviderId,
      slotId: r.slot_id ? String(r.slot_id) : null,
      model: r.model ? String(r.model) : null,
      permissionMode: String(r.permission_mode) as PermissionMode,
      worktreeId: r.worktree_id ? String(r.worktree_id) : null,
      nativeSessions: JSON.parse(String(r.native_sessions_json || '{}')) as Record<string, string>,
      status: String(r.status) as Thread['status'],
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at)
    };
  }

  createThread(input: {
    projectId: string;
    title: string;
    providerId: ProviderId;
    slotId: string | null;
    model: string | null;
    permissionMode: PermissionMode;
    worktreeId: string | null;
  }): Thread {
    const id = `thr_${randomUUID().slice(0, 10)}`;
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO threads (
          id, project_id, title, provider_id, slot_id, model,
          permission_mode, worktree_id, native_sessions_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '{}', 'idle', ?, ?)`
      )
      .run(
        id,
        input.projectId,
        input.title,
        input.providerId,
        input.slotId,
        input.model,
        input.permissionMode,
        input.worktreeId,
        now,
        now
      );
    return this.getThread(id)!;
  }

  getThread(id: string): Thread | null {
    const r = this.db.prepare('SELECT * FROM threads WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    return r ? this.mapThreadRow(r) : null;
  }

  listThreads(projectId?: string): Thread[] {
    const rows = (
      projectId
        ? this.db
            .prepare('SELECT * FROM threads WHERE project_id = ? ORDER BY updated_at DESC')
            .all(projectId)
        : this.db.prepare('SELECT * FROM threads ORDER BY updated_at DESC').all()
    ) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapThreadRow(r));
  }

  updateThread(
    id: string,
    patch: Partial<{
      title: string;
      providerId: ProviderId;
      slotId: string | null;
      model: string | null;
      permissionMode: PermissionMode;
      worktreeId: string | null;
      nativeSessions: Record<string, string>;
      status: Thread['status'];
    }>
  ): Thread | null {
    const existing = this.getThread(id);
    if (!existing) return null;
    this.db
      .prepare(
        `UPDATE threads SET
          title = ?, provider_id = ?, slot_id = ?, model = ?,
          permission_mode = ?, worktree_id = ?, native_sessions_json = ?, status = ?, updated_at = ?
        WHERE id = ?`
      )
      .run(
        patch.title ?? existing.title,
        patch.providerId ?? existing.providerId,
        patch.slotId !== undefined ? patch.slotId : existing.slotId,
        patch.model !== undefined ? patch.model : existing.model,
        patch.permissionMode ?? existing.permissionMode,
        patch.worktreeId !== undefined ? patch.worktreeId : existing.worktreeId,
        JSON.stringify(patch.nativeSessions ?? existing.nativeSessions),
        patch.status ?? existing.status,
        nowIso(),
        id
      );
    return this.getThread(id);
  }

  insertTurn(turn: TurnRecord): void {
    this.db
      .prepare(
        `INSERT INTO turns (
          id, thread_id, provider_id, slot_id, model, user_prompt,
          assistant_text, thought_text, status, usage_json, duration_ms, error, created_at, completed_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        turn.id,
        turn.threadId,
        turn.providerId,
        turn.slotId,
        turn.model,
        turn.userPrompt,
        turn.assistantText,
        turn.thoughtText,
        turn.status,
        JSON.stringify(turn.usage),
        turn.durationMs,
        turn.error,
        turn.createdAt,
        turn.completedAt
      );
  }

  updateTurn(id: string, patch: Partial<TurnRecord>): void {
    const existing = this.db.prepare('SELECT * FROM turns WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) return;
    this.db
      .prepare(
        `UPDATE turns SET
          provider_id = ?, slot_id = ?, model = ?, assistant_text = ?,
          thought_text = ?, status = ?, usage_json = ?, duration_ms = ?, error = ?, completed_at = ?
        WHERE id = ?`
      )
      .run(
        patch.providerId ?? String(existing.provider_id),
        patch.slotId ?? String(existing.slot_id),
        patch.model ?? String(existing.model),
        patch.assistantText ?? String(existing.assistant_text),
        patch.thoughtText ?? String(existing.thought_text),
        patch.status ?? String(existing.status),
        JSON.stringify(patch.usage ?? JSON.parse(String(existing.usage_json))),
        patch.durationMs ?? Number(existing.duration_ms),
        patch.error !== undefined ? patch.error : (existing.error ? String(existing.error) : null),
        patch.completedAt !== undefined
          ? patch.completedAt
          : (existing.completed_at ? String(existing.completed_at) : null),
        id
      );
  }

  listTurns(threadId: string): TurnRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM turns WHERE thread_id = ? ORDER BY created_at ASC')
      .all(threadId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      threadId: String(r.thread_id),
      providerId: String(r.provider_id) as ProviderId,
      slotId: String(r.slot_id),
      model: String(r.model),
      userPrompt: String(r.user_prompt),
      assistantText: String(r.assistant_text),
      thoughtText: String(r.thought_text),
      status: String(r.status) as TurnRecord['status'],
      usage: JSON.parse(String(r.usage_json)) as TurnRecord['usage'],
      durationMs: Number(r.duration_ms),
      error: r.error ? String(r.error) : null,
      createdAt: String(r.created_at),
      completedAt: r.completed_at ? String(r.completed_at) : null
    }));
  }

  appendEvent(event: UnifiedAgentEvent): void {
    this.db
      .prepare(
        `INSERT INTO events (seq, id, thread_id, turn_id, type, payload_json, timestamp)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        event.seq,
        event.id,
        event.threadId,
        event.turnId,
        event.type,
        JSON.stringify(event),
        event.timestamp
      );
  }

  listEvents(threadId?: string, sinceSeq = 0, limit = 500): UnifiedAgentEvent[] {
    const params: SQLInputValue[] = [sinceSeq];
    let sql = 'SELECT payload_json FROM events WHERE seq > ?';
    if (threadId) {
      sql += ' AND thread_id = ?';
      params.push(threadId);
    }
    sql += ' ORDER BY seq ASC LIMIT ?';
    params.push(limit);
    const rows = this.db.prepare(sql).all(...params) as Array<{ payload_json: string }>;
    return rows.map((r) => JSON.parse(r.payload_json) as UnifiedAgentEvent);
  }

  // --- Pipelines & Arenas ---
  savePipeline(run: PipelineRun): void {
    this.db
      .prepare(
        `INSERT INTO pipelines (id, project_id, title, payload_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, status = excluded.status, updated_at = excluded.updated_at`
      )
      .run(
        run.id,
        run.projectId,
        run.title,
        JSON.stringify(run),
        run.status,
        run.createdAt,
        run.updatedAt
      );
  }

  getPipeline(id: string): PipelineRun | null {
    const r = this.db.prepare('SELECT payload_json FROM pipelines WHERE id = ?').get(id) as
      | { payload_json: string }
      | undefined;
    return r ? (JSON.parse(r.payload_json) as PipelineRun) : null;
  }

  listPipelines(projectId?: string): PipelineRun[] {
    const rows = (
      projectId
        ? this.db
            .prepare('SELECT payload_json FROM pipelines WHERE project_id = ? ORDER BY updated_at DESC')
            .all(projectId)
        : this.db.prepare('SELECT payload_json FROM pipelines ORDER BY updated_at DESC').all()
    ) as Array<{ payload_json: string }>;
    return rows.map((r) => JSON.parse(r.payload_json) as PipelineRun);
  }

  saveArena(run: ArenaRun): void {
    this.db
      .prepare(
        `INSERT INTO arenas (id, project_id, title, payload_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET payload_json = excluded.payload_json, status = excluded.status, updated_at = excluded.updated_at`
      )
      .run(
        run.id,
        run.projectId,
        run.title,
        JSON.stringify(run),
        run.status,
        run.createdAt,
        run.updatedAt
      );
  }

  getArena(id: string): ArenaRun | null {
    const r = this.db.prepare('SELECT payload_json FROM arenas WHERE id = ?').get(id) as
      | { payload_json: string }
      | undefined;
    return r ? (JSON.parse(r.payload_json) as ArenaRun) : null;
  }

  listArenas(projectId?: string): ArenaRun[] {
    const rows = (
      projectId
        ? this.db
            .prepare('SELECT payload_json FROM arenas WHERE project_id = ? ORDER BY updated_at DESC')
            .all(projectId)
        : this.db.prepare('SELECT payload_json FROM arenas ORDER BY updated_at DESC').all()
    ) as Array<{ payload_json: string }>;
    return rows.map((r) => JSON.parse(r.payload_json) as ArenaRun);
  }

  // --- Blackboard & File Locks ---
  listEntries(projectId: string): BlackboardEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM blackboard WHERE project_id = ? ORDER BY updated_at DESC')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      key: String(r.key),
      value: String(r.value),
      author: String(r.author),
      kind: String(r.kind) as BlackboardEntry['kind'],
      updatedAt: String(r.updated_at)
    }));
  }

  upsertEntry(entry: Omit<BlackboardEntry, 'id' | 'updatedAt'>): BlackboardEntry {
    const now = nowIso();
    const id = `bb_${randomUUID().slice(0, 8)}`;
    this.db
      .prepare(
        `INSERT INTO blackboard (id, project_id, key, value, author, kind, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(project_id, key) DO UPDATE SET value = excluded.value, author = excluded.author, kind = excluded.kind, updated_at = excluded.updated_at`
      )
      .run(id, entry.projectId, entry.key, entry.value, entry.author, entry.kind, now);
    const saved = this.db
      .prepare('SELECT * FROM blackboard WHERE project_id = ? AND key = ?')
      .get(entry.projectId, entry.key) as Record<string, unknown>;
    return {
      id: String(saved.id),
      projectId: String(saved.project_id),
      key: String(saved.key),
      value: String(saved.value),
      author: String(saved.author),
      kind: String(saved.kind) as BlackboardEntry['kind'],
      updatedAt: String(saved.updated_at)
    };
  }

  listLocks(projectId: string): FileLock[] {
    const rows = this.db
      .prepare('SELECT * FROM file_locks WHERE project_id = ? ORDER BY acquired_at ASC')
      .all(projectId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      projectId: String(r.project_id),
      filePath: String(r.file_path),
      holderTaskId: String(r.holder_task_id),
      holderAgent: String(r.holder_agent),
      acquiredAt: String(r.acquired_at)
    }));
  }

  acquireLock(
    projectId: string,
    filePath: string,
    holderTaskId: string,
    holderAgent: string
  ): { ok: boolean; lock: FileLock; conflictWith?: FileLock } {
    const existing = this.db
      .prepare('SELECT * FROM file_locks WHERE project_id = ? AND file_path = ?')
      .get(projectId, filePath) as Record<string, unknown> | undefined;
    if (existing && String(existing.holder_task_id) !== holderTaskId) {
      const conflictWith: FileLock = {
        projectId: String(existing.project_id),
        filePath: String(existing.file_path),
        holderTaskId: String(existing.holder_task_id),
        holderAgent: String(existing.holder_agent),
        acquiredAt: String(existing.acquired_at)
      };
      return { ok: false, lock: conflictWith, conflictWith };
    }
    const now = nowIso();
    this.db
      .prepare(
        `INSERT INTO file_locks (project_id, file_path, holder_task_id, holder_agent, acquired_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(project_id, file_path) DO UPDATE SET holder_task_id = excluded.holder_task_id, holder_agent = excluded.holder_agent, acquired_at = excluded.acquired_at`
      )
      .run(projectId, filePath, holderTaskId, holderAgent, now);
    const lock: FileLock = { projectId, filePath, holderTaskId, holderAgent, acquiredAt: now };
    return { ok: true, lock };
  }

  releaseLocks(projectId: string, holderTaskId: string, filePaths?: string[]): number {
    if (!filePaths || filePaths.length === 0) {
      const res = this.db
        .prepare('DELETE FROM file_locks WHERE project_id = ? AND holder_task_id = ?')
        .run(projectId, holderTaskId);
      return Number(res.changes);
    }
    let total = 0;
    const stmt = this.db.prepare(
      'DELETE FROM file_locks WHERE project_id = ? AND holder_task_id = ? AND file_path = ?'
    );
    for (const fp of filePaths) {
      total += Number(stmt.run(projectId, holderTaskId, fp).changes);
    }
    return total;
  }

  // --- Local Memory Fallback ---
  save(content: string, concepts: string[], project?: string): MemoryRecord {
    const id = `lmem_${randomUUID().slice(0, 8)}`;
    const createdAt = nowIso();
    this.db
      .prepare(
        'INSERT INTO local_memories (id, content, concepts_json, project, created_at) VALUES (?, ?, ?, ?, ?)'
      )
      .run(id, content, JSON.stringify(concepts), project ?? null, createdAt);
    return { id, content, concepts, project, source: 'local-sqlite', createdAt };
  }

  search(query: string, limit = 8): MemoryRecord[] {
    const terms = query
      .toLowerCase()
      .split(/\s+/)
      .map((t) => t.trim())
      .filter(Boolean);
    const rows = this.db
      .prepare('SELECT * FROM local_memories ORDER BY created_at DESC LIMIT 200')
      .all() as Array<Record<string, unknown>>;

    const scored: MemoryRecord[] = [];
    for (const r of rows) {
      const content = String(r.content);
      const concepts = JSON.parse(String(r.concepts_json || '[]')) as string[];
      const hay = `${content} ${concepts.join(' ')}`.toLowerCase();
      let hits = 0;
      for (const term of terms) {
        if (hay.includes(term)) hits += 1;
      }
      if (terms.length === 0 || hits > 0) {
        scored.push({
          id: String(r.id),
          content,
          concepts,
          project: r.project ? String(r.project) : undefined,
          source: 'local-sqlite',
          createdAt: String(r.created_at),
          score: terms.length === 0 ? 1 : hits / terms.length
        });
      }
    }
    return scored.sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, limit);
  }
}
