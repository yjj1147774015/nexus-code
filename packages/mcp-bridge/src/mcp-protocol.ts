import { z } from 'zod';
import { AgentMemoryClient } from './agentmemory-client.js';
import type { BlackboardStoreBackend } from './blackboard-service.js';

export interface McpRuntimeContext {
  projectId: string;
  taskId: string;
  agentId: string;
}

export interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const TOOLS = [
  {
    name: 'nexus_blackboard_read',
    description: 'Read shared architectural decisions, interface contracts, and peer Q&A from the project Blackboard.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        key: { type: 'string' }
      }
    }
  },
  {
    name: 'nexus_blackboard_write',
    description: 'Publish a shared contract, architectural decision, or peer question/answer to the project Blackboard.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        key: { type: 'string' },
        value: { type: 'string' },
        kind: { type: 'string', enum: ['contract', 'decision', 'question', 'answer', 'note'] },
        author: { type: 'string' }
      },
      required: ['key', 'value']
    }
  },
  {
    name: 'nexus_file_lock',
    description: 'Acquire advisory file locks before modifying shared files during multi-agent parallel execution.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        taskId: { type: 'string' },
        agentId: { type: 'string' },
        filePaths: { type: 'array', items: { type: 'string' } }
      },
      required: ['filePaths']
    }
  },
  {
    name: 'nexus_file_unlock',
    description: 'Release advisory file locks held by the current task after edits finish.',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: 'string' },
        taskId: { type: 'string' },
        filePaths: { type: 'array', items: { type: 'string' } }
      }
    }
  },
  {
    name: 'nexus_memory_search',
    description: 'Search cross-agent persistent memory (AgentMemory + local SQLite fallback) for past learnings and decisions.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        limit: { type: 'number' }
      },
      required: ['query']
    }
  },
  {
    name: 'nexus_memory_save',
    description: 'Save a verified architectural decision or pitfall lesson into shared cross-agent memory.',
    inputSchema: {
      type: 'object',
      properties: {
        content: { type: 'string' },
        concepts: { type: 'array', items: { type: 'string' } },
        project: { type: 'string' }
      },
      required: ['content']
    }
  }
];

export class NexusMcpDispatcher {
  constructor(
    private readonly blackboard: BlackboardStoreBackend,
    private readonly memory: AgentMemoryClient,
    private readonly defaultContext: McpRuntimeContext = {
      projectId: 'default',
      taskId: 'main',
      agentId: 'nexus-agent'
    }
  ) {}

  async handleRequest(
    req: JsonRpcRequest,
    ctx: Partial<McpRuntimeContext> = {}
  ): Promise<JsonRpcResponse | null> {
    const id = req.id ?? null;
    if (req.method === 'notifications/initialized') {
      return null;
    }
    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'nexus-orchestrator-mcp', version: '1.0.0' }
        }
      };
    }
    if (req.method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: TOOLS }
      };
    }
    if (req.method === 'tools/call') {
      const name = String(req.params?.name ?? '');
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const resolvedCtx: McpRuntimeContext = {
        projectId: String(args.projectId || ctx.projectId || this.defaultContext.projectId),
        taskId: String(args.taskId || ctx.taskId || this.defaultContext.taskId),
        agentId: String(args.author || args.agentId || ctx.agentId || this.defaultContext.agentId)
      };

      try {
        const resultPayload = await this.executeTool(name, args, resolvedCtx);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: JSON.stringify(resultPayload, null, 2) }]
          }
        };
      } catch (error) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: error instanceof Error ? error.message : String(error)
              }
            ]
          }
        };
      }
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${req.method}` }
    };
  }

  private async executeTool(
    name: string,
    args: Record<string, unknown>,
    ctx: McpRuntimeContext
  ): Promise<unknown> {
    switch (name) {
      case 'nexus_blackboard_read': {
        const entries = this.blackboard.listEntries(ctx.projectId);
        const locks = this.blackboard.listLocks(ctx.projectId);
        const keyFilter = typeof args.key === 'string' ? args.key : null;
        return {
          projectId: ctx.projectId,
          entries: keyFilter ? entries.filter((e) => e.key === keyFilter) : entries,
          locks
        };
      }
      case 'nexus_blackboard_write': {
        const schema = z.object({
          key: z.string().min(1),
          value: z.string().min(1),
          kind: z.enum(['contract', 'decision', 'question', 'answer', 'note']).default('note')
        });
        const parsed = schema.parse(args);
        const entry = this.blackboard.upsertEntry({
          projectId: ctx.projectId,
          key: parsed.key,
          value: parsed.value,
          kind: parsed.kind,
          author: ctx.agentId
        });
        return { saved: true, entry };
      }
      case 'nexus_file_lock': {
        const filePaths = z.array(z.string().min(1)).parse(args.filePaths);
        const results = filePaths.map((filePath) =>
          this.blackboard.acquireLock(ctx.projectId, filePath, ctx.taskId, ctx.agentId)
        );
        return {
          allAcquired: results.every((r) => r.ok),
          results
        };
      }
      case 'nexus_file_unlock': {
        const filePaths = args.filePaths ? z.array(z.string()).parse(args.filePaths) : undefined;
        const released = this.blackboard.releaseLocks(ctx.projectId, ctx.taskId, filePaths);
        return { released };
      }
      case 'nexus_memory_search': {
        const query = z.string().min(1).parse(args.query);
        const limit = typeof args.limit === 'number' ? args.limit : 6;
        const records = await this.memory.search(query, limit);
        return { query, count: records.length, records };
      }
      case 'nexus_memory_save': {
        const content = z.string().min(1).parse(args.content);
        const concepts = Array.isArray(args.concepts) ? args.concepts.map(String) : ['nexuscode'];
        const project = typeof args.project === 'string' ? args.project : ctx.projectId;
        const saved = await this.memory.save(content, concepts, project);
        return { saved };
      }
      default:
        throw new Error(`Unknown MCP tool: ${name}`);
    }
  }
}
