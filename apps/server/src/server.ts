import {
  BUILT_IN_PROVIDERS,
  CHINESE_GATEWAY_PRESETS,
  ClientToServerMessageSchema,
  CreateArenaInputSchema,
  CreateSlotInputSchema,
  FailoverPolicySchema,
  LineReviewCommentSchema,
  PermissionModeSchema,
  PipelineDefinitionSchema,
  ProviderIdSchema,
  type ServerToClientMessage,
  UpdateSlotInputSchema
} from '@nexuscode/contracts';
import { AgentMemoryClient, NexusMcpDispatcher } from '@nexuscode/mcp-bridge';
import { discoverAllProviders, getNexusHome } from '@nexuscode/platform';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import { GitWorktreeManager } from './git/worktree-manager.js';
import { ArenaEngine } from './orchestrator/arena-engine.js';
import { PipelineEngine } from './orchestrator/pipeline-engine.js';
import { ThreadService } from './orchestrator/thread-service.js';
import { AccountPoolManager } from './pool/account-pool-manager.js';
import { DriverRegistry } from './providers/driver-registry.js';
import { NexusDatabase } from './storage/database.js';

export interface NexusServerOptions {
  host?: string;
  port?: number;
  nexusHome?: string;
  dbPath?: string;
  webDistDir?: string;
  mcpStdioScriptPath?: string;
  authToken?: string;
  requireAuth?: boolean;
}

export interface NexusServerInstance {
  httpServer: Server;
  wsServer: WebSocketServer;
  port: number;
  host: string;
  authToken: string;
  nexusHome: string;
  db: NexusDatabase;
  pool: AccountPoolManager;
  worktrees: GitWorktreeManager;
  threads: ThreadService;
  pipelines: PipelineEngine;
  arenas: ArenaEngine;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function getModuleDir(): string {
  try {
    if (typeof __dirname !== 'undefined') return __dirname;
  } catch {
    // ignore
  }
  try {
    if (import.meta?.url) return dirname(fileURLToPath(import.meta.url));
  } catch {
    // ignore
  }
  return process.cwd();
}

function defaultMcpStdioPath(): string {
  const baseDir = getModuleDir();
  const candidates = [
    resolve(baseDir, 'mcp-stdio-server.cjs'),
    resolve(baseDir, '../../mcp-bridge/dist/mcp-stdio-server.js')
  ];
  return candidates.find((c) => existsSync(c)) ?? candidates[0]!;
}

function defaultWebDistDir(): string {
  const baseDir = getModuleDir();
  const candidates = [
    resolve(baseDir, 'web'),
    resolve(baseDir, '../../web/dist')
  ];
  return candidates.find((c) => existsSync(c)) ?? candidates[0]!;
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  return JSON.parse(raw) as Record<string, unknown>;
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function getLanAddresses(): string[] {
  const nets = networkInterfaces();
  const ips: string[] = [];
  for (const list of Object.values(nets)) {
    for (const info of list ?? []) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

export async function startNexusServer(
  options: NexusServerOptions = {}
): Promise<NexusServerInstance> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4399;
  const nexusHome = options.nexusHome ?? getNexusHome();
  mkdirSync(nexusHome, { recursive: true });

  const dbPath = options.dbPath ?? join(nexusHome, 'nexus.sqlite');
  const db = new NexusDatabase(dbPath);
  const pool = new AccountPoolManager(db);
  pool.syncHostSlots();

  const worktrees = new GitWorktreeManager(db, nexusHome);
  const drivers = new DriverRegistry();
  const memoryClient = new AgentMemoryClient({ privateFallback: db });
  const mcpDispatcher = new NexusMcpDispatcher(db, memoryClient);
  const authToken = options.authToken ?? randomBytes(18).toString('hex');
  const requireAuth = Boolean(options.requireAuth || (host !== '127.0.0.1' && host !== 'localhost'));

  let activePort = requestedPort;
  const getMcpHttpUrl = () => `http://127.0.0.1:${activePort}/api/mcp`;
  const mcpStdioScriptPath = options.mcpStdioScriptPath ?? defaultMcpStdioPath();
  const webDistDir = options.webDistDir ?? defaultWebDistDir();

  const threads = new ThreadService(db, worktrees, pool, drivers, {
    nexusHome,
    mcpStdioScriptPath,
    getMcpHttpUrl,
    authToken: requireAuth ? authToken : undefined
  });

  const pipelines = new PipelineEngine(db, worktrees, pool, drivers, {
    nexusHome,
    mcpStdioScriptPath,
    getMcpHttpUrl,
    authToken: requireAuth ? authToken : undefined
  });

  const arenas = new ArenaEngine(db, worktrees, pool, drivers, {
    nexusHome,
    mcpStdioScriptPath,
    getMcpHttpUrl,
    authToken: requireAuth ? authToken : undefined
  });

  const wsClients = new Set<{ ws: WebSocket; threadId?: string }>();
  const broadcast = (msg: ServerToClientMessage, targetThreadId?: string) => {
    const raw = JSON.stringify(msg);
    for (const client of wsClients) {
      if (client.ws.readyState !== WebSocket.OPEN) continue;
      if (targetThreadId && client.threadId && client.threadId !== targetThreadId) continue;
      client.ws.send(raw);
    }
  };

  threads.on('agentEvent', (event) => broadcast({ type: 'event', event }, event.threadId));
  threads.on('threadUpdated', (thread) => broadcast({ type: 'thread.updated', thread }));
  pipelines.on('pipelineUpdated', (pipeline) => broadcast({ type: 'pipeline.updated', pipeline }));
  arenas.on('arenaUpdated', (arena) => broadcast({ type: 'arena.updated', arena }));

  const isAuthorized = (req: IncomingMessage, url: URL): boolean => {
    if (!requireAuth) return true;
    const header = req.headers.authorization ?? '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const queryToken = url.searchParams.get('token') ?? '';
    return bearer === authToken || queryToken === authToken;
  };

  const httpServer = createServer(async (req, res) => {
    const method = req.method ?? 'GET';
    const url = new URL(req.url ?? '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;

    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-Nexus-Project-Id,X-Nexus-Task-Id,X-Nexus-Agent-Id');
    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === '/api/health') {
      sendJson(res, 200, { ok: true, version: '1.0.0', port: activePort });
      return;
    }

    if (pathname.startsWith('/api/') && !isAuthorized(req, url)) {
      sendJson(res, 401, { error: 'Unauthorized: invalid or missing pairing token' });
      return;
    }

    try {
      if (method === 'GET' && pathname === '/api/overview') {
        const [providers, agentMemoryOnline] = await Promise.all([
          discoverAllProviders(),
          memoryClient.isOnline()
        ]);
        sendJson(res, 200, {
          version: '1.0.0',
          nexusHome,
          platform: process.platform,
          arch: process.arch,
          agentMemoryOnline,
          providers,
          catalog: BUILT_IN_PROVIDERS,
          gatewayPresets: CHINESE_GATEWAY_PRESETS,
          slots: db.listSlots(),
          projects: db.listProjects(),
          failoverPolicy: db.getFailoverPolicy()
        });
        return;
      }

      if (method === 'GET' && pathname === '/api/providers/discover') {
        const providers = await discoverAllProviders();
        sendJson(res, 200, { providers });
        return;
      }

      if (method === 'GET' && pathname === '/api/pairing') {
        const ips = getLanAddresses();
        const urls = ips.map((ip) => `http://${ip}:${activePort}/?token=${authToken}`);
        sendJson(res, 200, {
          host,
          port: activePort,
          requireAuth,
          authToken,
          localUrl: `http://127.0.0.1:${activePort}/`,
          remoteUrls: urls
        });
        return;
      }

      // Slots CRUD
      if (method === 'GET' && pathname === '/api/slots') {
        sendJson(res, 200, { slots: db.listSlots() });
        return;
      }
      if (method === 'POST' && pathname === '/api/slots/sync') {
        const added = pool.syncHostSlots();
        sendJson(res, 200, { added, slots: db.listSlots() });
        return;
      }
      if (method === 'POST' && pathname === '/api/slots') {
        const body = CreateSlotInputSchema.parse(await readJsonBody(req));
        const slot = db.createSlot(body, 'manual');
        sendJson(res, 201, { slot });
        return;
      }
      const slotMatch = /^\/api\/slots\/([^/]+)$/.exec(pathname);
      if (slotMatch) {
        const slotId = decodeURIComponent(slotMatch[1]!);
        if (method === 'PATCH') {
          const patch = UpdateSlotInputSchema.parse(await readJsonBody(req));
          const slot = db.updateSlot(slotId, patch);
          if (!slot) return sendJson(res, 404, { error: 'Slot not found' });
          return sendJson(res, 200, { slot });
        }
        if (method === 'DELETE') {
          const ok = db.deleteSlot(slotId);
          return sendJson(res, ok ? 200 : 404, { deleted: ok });
        }
      }
      const slotResetMatch = /^\/api\/slots\/([^/]+)\/reset$/.exec(pathname);
      if (method === 'POST' && slotResetMatch) {
        const slot = pool.resetSlotHealth(decodeURIComponent(slotResetMatch[1]!));
        if (!slot) return sendJson(res, 404, { error: 'Slot not found' });
        return sendJson(res, 200, { slot });
      }

      // Failover Policy
      if (method === 'GET' && pathname === '/api/settings/failover') {
        sendJson(res, 200, { policy: db.getFailoverPolicy() });
        return;
      }
      if (method === 'PUT' && pathname === '/api/settings/failover') {
        const policy = db.saveFailoverPolicy(FailoverPolicySchema.parse(await readJsonBody(req)));
        sendJson(res, 200, { policy });
        return;
      }

      // Projects
      if (method === 'GET' && pathname === '/api/projects') {
        sendJson(res, 200, { projects: db.listProjects() });
        return;
      }
      if (method === 'POST' && pathname === '/api/projects') {
        const body = z
          .object({ repoPath: z.string().min(1), name: z.string().optional() })
          .parse(await readJsonBody(req));
        const info = await worktrees.inspectRepo(body.repoPath);
        const derivedName =
          body.name?.trim() ||
          info.resolvedPath.split(/[\\/]/).filter(Boolean).pop() ||
          'project';
        const project = db.upsertProject({
          name: derivedName,
          repoPath: info.resolvedPath,
          defaultBranch: info.defaultBranch,
          isGitRepo: info.isGitRepo
        });
        sendJson(res, 201, { project });
        return;
      }

      // Threads
      if (method === 'GET' && pathname === '/api/threads') {
        const projectId = url.searchParams.get('projectId') ?? undefined;
        sendJson(res, 200, { threads: db.listThreads(projectId) });
        return;
      }
      if (method === 'POST' && pathname === '/api/threads') {
        const body = z
          .object({
            projectId: z.string().min(1),
            title: z.string().min(1),
            providerId: ProviderIdSchema,
            slotId: z.string().nullable().optional(),
            model: z.string().nullable().optional(),
            permissionMode: PermissionModeSchema.optional(),
            useWorktree: z.boolean().optional()
          })
          .parse(await readJsonBody(req));
        const thread = await threads.createThread(body);
        sendJson(res, 201, { thread });
        return;
      }

      const threadMatch = /^\/api\/threads\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && threadMatch) {
        const threadId = decodeURIComponent(threadMatch[1]!);
        const thread = db.getThread(threadId);
        if (!thread) return sendJson(res, 404, { error: 'Thread not found' });
        const turns = db.listTurns(threadId);
        const events = db.listEvents(threadId, 0, 1000);
        const checkpoints = thread.worktreeId ? db.listCheckpoints(thread.worktreeId) : [];
        return sendJson(res, 200, { thread, turns, events, checkpoints });
      }

      const turnMatch = /^\/api\/threads\/([^/]+)\/turns$/.exec(pathname);
      if (method === 'POST' && turnMatch) {
        const threadId = decodeURIComponent(turnMatch[1]!);
        const body = z
          .object({
            prompt: z.string().min(1),
            providerId: ProviderIdSchema.optional(),
            slotId: z.string().nullable().optional(),
            model: z.string().nullable().optional(),
            permissionMode: PermissionModeSchema.optional(),
            reviewComments: z.array(LineReviewCommentSchema).optional(),
            wait: z.boolean().optional()
          })
          .parse(await readJsonBody(req));

        const promise = threads.sendTurn({ threadId, ...body });
        if (body.wait === false) {
          promise.catch(() => {});
          return sendJson(res, 202, { accepted: true, threadId });
        }
        const turn = await promise;
        return sendJson(res, 200, { turn });
      }

      const cancelMatch = /^\/api\/threads\/([^/]+)\/cancel$/.exec(pathname);
      if (method === 'POST' && cancelMatch) {
        const ok = threads.cancelThread(decodeURIComponent(cancelMatch[1]!));
        return sendJson(res, 200, { cancelled: ok });
      }

      const diffMatch = /^\/api\/threads\/([^/]+)\/diff$/.exec(pathname);
      if (method === 'GET' && diffMatch) {
        const diff = await threads.getThreadDiff(decodeURIComponent(diffMatch[1]!));
        return sendJson(res, 200, { diff });
      }

      const cpMatch = /^\/api\/threads\/([^/]+)\/checkpoint$/.exec(pathname);
      if (method === 'POST' && cpMatch) {
        const threadId = decodeURIComponent(cpMatch[1]!);
        const thread = db.getThread(threadId);
        if (!thread?.worktreeId) return sendJson(res, 400, { error: 'Thread has no worktree' });
        const body = z.object({ label: z.string().default('Manual checkpoint') }).parse(await readJsonBody(req));
        const checkpoint = await worktrees.createCheckpoint({
          worktreeId: thread.worktreeId,
          threadId,
          label: body.label
        });
        return sendJson(res, 201, { checkpoint });
      }

      const rbMatch = /^\/api\/threads\/([^/]+)\/rollback$/.exec(pathname);
      if (method === 'POST' && rbMatch) {
        const body = z.object({ checkpointId: z.string().min(1) }).parse(await readJsonBody(req));
        const checkpoint = await worktrees.rollbackToCheckpoint(body.checkpointId);
        return sendJson(res, 200, { rolledBackTo: checkpoint });
      }

      const mergeThreadMatch = /^\/api\/threads\/([^/]+)\/merge$/.exec(pathname);
      if (method === 'POST' && mergeThreadMatch) {
        const threadId = decodeURIComponent(mergeThreadMatch[1]!);
        const thread = db.getThread(threadId);
        if (!thread?.worktreeId) return sendJson(res, 400, { error: 'Thread has no worktree' });
        const project = db.getProject(thread.projectId);
        if (!project) return sendJson(res, 404, { error: 'Project not found' });
        const body = z
          .object({ commitMessage: z.string().optional() })
          .parse(await readJsonBody(req));
        const merged = await worktrees.squashMergeWorktree({
          repoPath: project.repoPath,
          worktreeId: thread.worktreeId,
          commitMessage: body.commitMessage || `nexus(${thread.providerId}): ${thread.title}`
        });
        return sendJson(res, 200, merged);
      }

      // Approvals
      const approvalMatch = /^\/api\/approvals\/([^/]+)$/.exec(pathname);
      if (method === 'POST' && approvalMatch) {
        const body = z
          .object({
            decision: z.enum(['allow_once', 'allow_always', 'reject']),
            note: z.string().optional()
          })
          .parse(await readJsonBody(req));
        const ok = threads.resolveApproval(
          decodeURIComponent(approvalMatch[1]!),
          body.decision,
          body.note
        );
        return sendJson(res, ok ? 200 : 404, { resolved: ok });
      }

      // Pipelines
      if (method === 'GET' && pathname === '/api/pipelines') {
        const projectId = url.searchParams.get('projectId') ?? undefined;
        return sendJson(res, 200, { pipelines: db.listPipelines(projectId) });
      }
      if (method === 'POST' && pathname === '/api/pipelines') {
        const def = PipelineDefinitionSchema.parse(await readJsonBody(req));
        const pipeline = await pipelines.startPipeline(def);
        return sendJson(res, 201, { pipeline });
      }
      const pipeMatch = /^\/api\/pipelines\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && pipeMatch) {
        const pipeline = db.getPipeline(decodeURIComponent(pipeMatch[1]!));
        if (!pipeline) return sendJson(res, 404, { error: 'Pipeline not found' });
        return sendJson(res, 200, { pipeline });
      }

      // Arenas
      if (method === 'GET' && pathname === '/api/arenas') {
        const projectId = url.searchParams.get('projectId') ?? undefined;
        return sendJson(res, 200, { arenas: db.listArenas(projectId) });
      }
      if (method === 'POST' && pathname === '/api/arenas') {
        const def = CreateArenaInputSchema.parse(await readJsonBody(req));
        const arena = await arenas.startArena(def);
        return sendJson(res, 201, { arena });
      }
      const arenaMatch = /^\/api\/arenas\/([^/]+)$/.exec(pathname);
      if (method === 'GET' && arenaMatch) {
        const arena = db.getArena(decodeURIComponent(arenaMatch[1]!));
        if (!arena) return sendJson(res, 404, { error: 'Arena not found' });
        return sendJson(res, 200, { arena });
      }
      const arenaMergeMatch = /^\/api\/arenas\/([^/]+)\/merge$/.exec(pathname);
      if (method === 'POST' && arenaMergeMatch) {
        const body = z
          .object({ contenderId: z.string().optional() })
          .parse(await readJsonBody(req));
        const arena = await arenas.mergeWinner(
          decodeURIComponent(arenaMergeMatch[1]!),
          body.contenderId
        );
        return sendJson(res, 200, { arena });
      }

      // Blackboard & Memory
      const bbMatch = /^\/api\/blackboard\/([^/]+)$/.exec(pathname);
      if (bbMatch) {
        const projectId = decodeURIComponent(bbMatch[1]!);
        if (method === 'GET') {
          return sendJson(res, 200, {
            entries: db.listEntries(projectId),
            locks: db.listLocks(projectId)
          });
        }
        if (method === 'POST') {
          const body = z
            .object({
              key: z.string().min(1),
              value: z.string().min(1),
              kind: z.enum(['contract', 'decision', 'question', 'answer', 'note']).default('note'),
              author: z.string().default('user')
            })
            .parse(await readJsonBody(req));
          const entry = db.upsertEntry({ projectId, ...body });
          broadcast({
            type: 'blackboard.snapshot',
            projectId,
            entries: db.listEntries(projectId),
            locks: db.listLocks(projectId)
          });
          return sendJson(res, 201, { entry });
        }
      }

      if (method === 'POST' && pathname === '/api/memory/search') {
        const body = z.object({ query: z.string().min(1), limit: z.number().optional() }).parse(await readJsonBody(req));
        const records = await memoryClient.search(body.query, body.limit ?? 8);
        return sendJson(res, 200, { records });
      }
      if (method === 'POST' && pathname === '/api/memory/save') {
        const body = z
          .object({
            content: z.string().min(1),
            concepts: z.array(z.string()).default(['nexuscode']),
            project: z.string().optional()
          })
          .parse(await readJsonBody(req));
        const record = await memoryClient.save(body.content, body.concepts, body.project);
        return sendJson(res, 201, { record });
      }

      // MCP HTTP JSON-RPC 2.0 endpoint
      if (method === 'POST' && pathname === '/api/mcp') {
        const rpcReq = await readJsonBody(req);
        const rpcRes = await mcpDispatcher.handleRequest(
          rpcReq as unknown as Parameters<NexusMcpDispatcher['handleRequest']>[0],
          {
            projectId: String(req.headers['x-nexus-project-id'] || 'default'),
            taskId: String(req.headers['x-nexus-task-id'] || 'main'),
            agentId: String(req.headers['x-nexus-agent-id'] || 'nexus-agent')
          }
        );
        if (!rpcRes) {
          res.writeHead(204);
          res.end();
          return;
        }
        sendJson(res, 200, rpcRes);
        return;
      }

      // Serve built static frontend
      if (method === 'GET' && !pathname.startsWith('/api/')) {
        if (existsSync(webDistDir)) {
          const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
          let filePath = resolve(webDistDir, safeRel);
          if (!filePath.startsWith(resolve(webDistDir)) || !existsSync(filePath) || statSync(filePath).isDirectory()) {
            filePath = resolve(webDistDir, 'index.html');
          }
          if (existsSync(filePath)) {
            const ext = extname(filePath);
            res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream' });
            res.end(readFileSync(filePath));
            return;
          }
        }
        sendJson(res, 200, {
          name: 'NexusCode Server',
          status: 'running',
          hint: 'Build @nexuscode/web to serve the UI at /'
        });
        return;
      }

      sendJson(res, 404, { error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      const status = err instanceof z.ZodError ? 400 : 500;
      sendJson(res, status, {
        error: err instanceof Error ? err.message : String(err)
      });
    }
  });

  const wsServer = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host || '127.0.0.1'}`);
    if (url.pathname !== '/ws') {
      socket.destroy();
      return;
    }
    if (!isAuthorized(req, url)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    wsServer.handleUpgrade(req, socket, head, (ws) => {
      wsServer.emit('connection', ws, req);
    });
  });

  wsServer.on('connection', (ws) => {
    const entry: { ws: WebSocket; threadId?: string } = { ws };
    wsClients.add(entry);
    ws.send(
      JSON.stringify({
        type: 'hello',
        version: '1.0.0',
        serverTime: new Date().toISOString()
      } satisfies ServerToClientMessage)
    );

    ws.on('message', async (raw) => {
      try {
        const msg = ClientToServerMessageSchema.parse(JSON.parse(raw.toString()));
        if (msg.type === 'subscribe') {
          entry.threadId = msg.threadId;
          if (msg.sinceSeq !== undefined) {
            for (const ev of db.listEvents(msg.threadId, msg.sinceSeq, 200)) {
              ws.send(JSON.stringify({ type: 'event', event: ev } satisfies ServerToClientMessage));
            }
          }
        } else if (msg.type === 'turn.send') {
          void threads.sendTurn(msg).catch((err) => {
            ws.send(
              JSON.stringify({
                type: 'error',
                message: err instanceof Error ? err.message : String(err)
              } satisfies ServerToClientMessage)
            );
          });
        } else if (msg.type === 'turn.cancel') {
          threads.cancelThread(msg.threadId);
        } else if (msg.type === 'approval.respond') {
          threads.resolveApproval(msg.requestId, msg.decision, msg.note);
        }
      } catch (err) {
        ws.send(
          JSON.stringify({
            type: 'error',
            message: err instanceof Error ? err.message : String(err)
          } satisfies ServerToClientMessage)
        );
      }
    });

    ws.on('close', () => {
      wsClients.delete(entry);
    });
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen);
    httpServer.listen(requestedPort, host, () => {
      const addr = httpServer.address();
      if (addr && typeof addr === 'object') {
        activePort = addr.port;
      }
      resolveListen();
    });
  });

  return {
    httpServer,
    wsServer,
    port: activePort,
    host,
    authToken,
    nexusHome,
    db,
    pool,
    worktrees,
    threads,
    pipelines,
    arenas,
    async close() {
      for (const c of wsClients) {
        c.ws.close();
      }
      wsClients.clear();
      await new Promise<void>((resolveClose) => wsServer.close(() => resolveClose()));
      await new Promise<void>((resolveClose) => httpServer.close(() => resolveClose()));
      db.close();
    }
  };
}
