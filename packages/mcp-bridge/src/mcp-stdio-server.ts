#!/usr/bin/env node
import { createInterface } from 'node:readline';

const serverUrl = (process.env.NEXUS_MCP_URL || 'http://127.0.0.1:4399/api/mcp').replace(/\/+$/, '');
const authToken = process.env.NEXUS_AUTH_TOKEN || '';
const projectId = process.env.NEXUS_PROJECT_ID || 'default';
const taskId = process.env.NEXUS_TASK_ID || 'main';
const agentId = process.env.NEXUS_AGENT_ID || 'nexus-agent';

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });

rl.on('line', async (raw) => {
  const line = raw.trim();
  if (!line) return;
  let parsed: { id?: unknown; method?: string };
  try {
    parsed = JSON.parse(line) as { id?: unknown; method?: string };
  } catch {
    return;
  }

  if (parsed.method === 'notifications/initialized') {
    return;
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Nexus-Project-Id': projectId,
      'X-Nexus-Task-Id': taskId,
      'X-Nexus-Agent-Id': agentId
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }
    const res = await fetch(serverUrl, {
      method: 'POST',
      headers,
      body: line
    });
    const text = await res.text();
    if (text.trim()) {
      process.stdout.write(`${text.trim()}\n`);
    }
  } catch (err) {
    if (parsed.id !== undefined) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: parsed.id,
          error: { code: -32000, message: err instanceof Error ? err.message : String(err) }
        })}\n`
      );
    }
  }
});
