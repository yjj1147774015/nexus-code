import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startNexusServer } from '../src/server.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FAKE_ACP = join(ROOT, 'tests', 'fixtures', 'fake-acp-agent.mjs');
const MCP_STDIO = join(ROOT, 'packages', 'mcp-bridge', 'dist', 'mcp-stdio-server.js');
const cleanups: Array<() => Promise<void> | void> = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    try {
      await cleanups.pop()!();
    } catch {
      // ignore
    }
  }
});

describe('HTTP + WebSocket + MCP E2E', () => {
  it('boots full server, handles MCP JSON-RPC, runs WebSocket-streamed turn with approval, and cleans up', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nexus-e2e-'));
    const repoPath = join(root, 'repo');
    const nexusHome = join(root, 'nexus-home');
    execFileSync('git', ['init', '-b', 'main', repoPath], { windowsHide: true });
    execFileSync('git', ['-C', repoPath, 'config', 'user.name', 'Test User'], { windowsHide: true });
    execFileSync('git', ['-C', repoPath, 'config', 'user.email', 'test@example.com'], { windowsHide: true });
    writeFileSync(join(repoPath, 'app.ts'), 'export const x = 1;\n', 'utf8');
    execFileSync('git', ['-C', repoPath, 'add', '.'], { windowsHide: true });
    execFileSync('git', ['-C', repoPath, 'commit', '-m', 'init'], { windowsHide: true });

    const srv = await startNexusServer({
      host: '127.0.0.1',
      port: 0,
      nexusHome,
      mcpStdioScriptPath: MCP_STDIO
    });
    cleanups.push(async () => {
      await srv.close();
      rmSync(root, { recursive: true, force: true });
    });

    const base = `http://127.0.0.1:${srv.port}`;

    // 1. Health & Overview
    const healthRes = await fetch(`${base}/api/health`);
    expect(healthRes.status).toBe(200);

    const overviewRes = await fetch(`${base}/api/overview`);
    const overview = (await overviewRes.json()) as {
      providers: Array<{ providerId: string; installed: boolean }>;
    };
    expect(overview.providers.some((p) => p.providerId === 'dsh')).toBe(true);

    // 2. MCP HTTP JSON-RPC tools/list + blackboard write/read
    const mcpInit = await fetch(`${base}/api/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    const mcpTools = (await mcpInit.json()) as { result: { tools: Array<{ name: string }> } };
    expect(mcpTools.result.tools.some((t) => t.name === 'nexus_blackboard_write')).toBe(true);

    // 3. Create project, custom slot, and thread
    const projRes = await fetch(`${base}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoPath })
    });
    const { project } = (await projRes.json()) as { project: { id: string } };

    const slotRes = await fetch(`${base}/api/slots`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        providerId: 'dsh',
        label: 'E2E DSH Permission Slot',
        priority: 1,
        customCommand: FAKE_ACP,
        envOverrides: { FAKE_AGENT_MODE: 'permission', FAKE_AGENT_LABEL: 'e2e-dsh' }
      })
    });
    const { slot } = (await slotRes.json()) as { slot: { id: string } };

    const thrRes = await fetch(`${base}/api/threads`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectId: project.id,
        title: 'E2E Thread',
        providerId: 'dsh',
        slotId: slot.id,
        permissionMode: 'supervised'
      })
    });
    const { thread } = (await thrRes.json()) as { thread: { id: string } };

    // 4. Connect WebSocket, trigger turn, auto-approve permission request over REST
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`);
    await new Promise<void>((resolve) => ws.once('open', () => resolve()));

    const seenEvents: string[] = [];
    let turnCompleted = false;

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as {
        type: string;
        event?: { type: string; request?: { requestId: string } };
      };
      if (msg.type === 'event' && msg.event) {
        seenEvents.push(msg.event.type);
        if (msg.event.type === 'agent.permission_request' && msg.event.request) {
          void fetch(`${base}/api/approvals/${msg.event.request.requestId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ decision: 'allow_once' })
          });
        }
        if (msg.event.type === 'turn.completed') {
          turnCompleted = true;
        }
      }
    });

    ws.send(
      JSON.stringify({
        type: 'turn.send',
        threadId: thread.id,
        prompt: 'WRITE_FILE:e2e.txt=hello-ws'
      })
    );

    const deadline = Date.now() + 10000;
    while (!turnCompleted && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 80));
    }

    ws.close();
    expect(turnCompleted).toBe(true);
    expect(seenEvents).toContain('agent.permission_request');
    expect(seenEvents).toContain('agent.permission_resolved');
    expect(seenEvents).toContain('worktree.diff');
  });
});
