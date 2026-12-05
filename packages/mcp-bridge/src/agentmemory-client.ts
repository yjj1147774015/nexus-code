export interface MemoryRecord {
  id: string;
  content: string;
  concepts: string[];
  project?: string;
  source: 'agentmemory' | 'local-sqlite';
  createdAt: string;
  score?: number;
}

export interface LocalMemoryFallback {
  save(content: string, concepts: string[], project?: string): MemoryRecord;
  search(query: string, limit: number): MemoryRecord[];
}

export class AgentMemoryClient {
  private readonly baseUrl: string;
  private readonly secret: string | undefined;

  constructor(
    options: {
      baseUrl?: string;
      secret?: string;
      privateFallback?: LocalMemoryFallback;
    } = {}
  ) {
    this.baseUrl = (options.baseUrl ?? process.env.AGENTMEMORY_URL ?? 'http://127.0.0.1:3111').replace(/\/+$/, '');
    this.secret = options.secret ?? process.env.AGENTMEMORY_SECRET;
    this.fallback = options.privateFallback;
  }

  private readonly fallback: LocalMemoryFallback | undefined;

  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.secret) {
      h.Authorization = `Bearer ${this.secret}`;
    }
    return h;
  }

  async isOnline(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/agentmemory/livez`, {
        signal: AbortSignal.timeout(1200)
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async save(content: string, concepts: string[], project?: string): Promise<MemoryRecord> {
    try {
      const res = await fetch(`${this.baseUrl}/agentmemory/remember`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ content, concepts, project }),
        signal: AbortSignal.timeout(3000)
      });
      if (res.ok) {
        const data = (await res.json()) as { id?: string; obsId?: string };
        const record: MemoryRecord = {
          id: data.id || data.obsId || `am_${Date.now()}`,
          content,
          concepts,
          project,
          source: 'agentmemory',
          createdAt: new Date().toISOString()
        };
        this.fallback?.save(content, concepts, project);
        return record;
      }
    } catch {
      // fall through to local SQLite fallback
    }
    if (this.fallback) {
      return this.fallback.save(content, concepts, project);
    }
    return {
      id: `mem_${Date.now()}`,
      content,
      concepts,
      project,
      source: 'local-sqlite',
      createdAt: new Date().toISOString()
    };
  }

  async search(query: string, limit = 8): Promise<MemoryRecord[]> {
    try {
      const res = await fetch(`${this.baseUrl}/agentmemory/smart-search`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({ query, limit }),
        signal: AbortSignal.timeout(3000)
      });
      if (res.ok) {
        const data = (await res.json()) as {
          results?: Array<{ obsId?: string; id?: string; title?: string; content?: string; score?: number; timestamp?: string }>;
          lessons?: Array<{ lessonId?: string; content?: string; tags?: string[]; score?: number; createdAt?: string }>;
        };
        const mapped: MemoryRecord[] = [];
        for (const r of data.results ?? []) {
          mapped.push({
            id: r.obsId || r.id || `am_${mapped.length}`,
            content: r.content || r.title || '',
            concepts: [],
            source: 'agentmemory',
            score: r.score,
            createdAt: r.timestamp || new Date().toISOString()
          });
        }
        for (const l of data.lessons ?? []) {
          mapped.push({
            id: l.lessonId || `lsn_${mapped.length}`,
            content: l.content || '',
            concepts: l.tags ?? [],
            source: 'agentmemory',
            score: l.score,
            createdAt: l.createdAt || new Date().toISOString()
          });
        }
        if (mapped.length > 0) {
          return mapped.slice(0, limit);
        }
      }
    } catch {
      // fall through to local fallback
    }
    return this.fallback ? this.fallback.search(query, limit) : [];
  }
}
