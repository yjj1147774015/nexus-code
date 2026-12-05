#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const mode = process.env.FAKE_AGENT_MODE || 'normal';
const agentLabel = process.env.FAKE_AGENT_LABEL || 'fake-acp';
const stateFile = process.env.FAKE_AGENT_STATE_FILE || '';

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let rpcCounter = 1000;
const pending = new Map();

function send(msg) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
}

function requestClient(method, params) {
  rpcCounter += 1;
  const id = rpcCounter;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    send({ id, method, params });
  });
}

if (mode === 'rate_limit_429') {
  process.stderr.write('Error: HTTP 429 Too Many Requests: rate_limit exceeded for slot\n');
  process.exit(1);
}

rl.on('line', async (raw) => {
  const line = raw.trim();
  if (!line) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }

  if (msg.id !== undefined && !msg.method) {
    const p = pending.get(msg.id);
    if (p) {
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    }
    return;
  }

  const { id, method, params = {} } = msg;

  if (method === 'initialize') {
    send({
      id,
      result: {
        protocolVersion: 1,
        agentCapabilities: { loadSession: true },
        agentInfo: { name: agentLabel, version: '1.0.0' }
      }
    });
    return;
  }

  if (method === 'session/new') {
    send({ id, result: { sessionId: `sess_${agentLabel}_1` } });
    return;
  }

  if (method === 'session/load' || method === 'session/set_mode') {
    send({ id, result: {} });
    return;
  }

  if (method === 'session/prompt') {
    const promptBlocks = Array.isArray(params.prompt) ? params.prompt : [];
    const promptText = promptBlocks.map((b) => b.text || '').join('\n');

    send({
      method: 'session/update',
      params: {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_thought_chunk',
          content: { type: 'text', text: `[${agentLabel}] analyzing task...` }
        }
      }
    });

    if (mode === 'permission') {
      const permRes = await requestClient('session/request_permission', {
        sessionId: params.sessionId,
        toolCall: {
          toolCallId: 'tc_perm_1',
          kind: 'execute',
          title: 'Run dangerous shell check',
          command: 'echo approved-command'
        },
        options: [
          { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
          { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }
        ]
      });
      if (permRes?.outcome?.outcome !== 'selected') {
        send({
          method: 'session/update',
          params: {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'Permission was rejected by user.' }
            }
          }
        });
        send({ id, result: { stopReason: 'end_turn', usage: { inputTokens: 10, outputTokens: 8 } } });
        return;
      }
    }

    // Allow prompts to trigger deterministic file edits via WRITE_FILE:<relPath>=<content>
    const writeMatches = [...promptText.matchAll(/WRITE_FILE:([^\s=]+)=([^\n]+)/g)];
    for (const m of writeMatches) {
      const rel = m[1];
      const content = m[2].replace(/\\n/g, '\n');
      const target = join(process.cwd(), rel);
      writeFileSync(target, `${content}\n`, 'utf8');
      send({
        method: 'session/update',
        params: {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: `tc_write_${rel}`,
            kind: 'edit',
            title: `Write ${rel}`
          }
        }
      });
      send({
        method: 'session/update',
        params: {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: `tc_write_${rel}`,
            status: 'completed',
            content: [{ type: 'content', content: { type: 'text', text: `Wrote ${rel}` } }]
          }
        }
      });
    }

    let responseText = `[${agentLabel}] Completed: ${promptText.slice(0, 120)}`;
    if (mode === 'planner') {
      responseText = [
        '```json',
        JSON.stringify([
          {
            id: 'mod_a',
            title: 'Create module A',
            description: 'WRITE_FILE:moduleA.txt=alpha-ready',
            providerId: 'dsh',
            targetFiles: ['moduleA.txt'],
            verifyCommand: 'node -e "process.exit(0)"',
            dependsOn: []
          },
          {
            id: 'mod_b',
            title: 'Create module B',
            description: 'WRITE_FILE:moduleB.txt=beta-ready',
            providerId: 'kimi',
            targetFiles: ['moduleB.txt'],
            verifyCommand: 'node -e "process.exit(0)"',
            dependsOn: []
          }
        ]),
        '```'
      ].join('\n');
    } else if (mode === 'reviewer') {
      responseText = '```json\n{"verdict":"approved","notes":"All tests and diffs verified."}\n```';
    } else if (mode === 'reviewer_reject_once') {
      const seen = stateFile && existsSync(stateFile) ? readFileSync(stateFile, 'utf8') : '';
      if (!seen) {
        if (stateFile) writeFileSync(stateFile, 'rejected_once', 'utf8');
        responseText = '```json\n{"verdict":"changes_requested","notes":"Please add header comment"}\n```';
      } else {
        responseText = '```json\n{"verdict":"approved","notes":"Approved on retry"}\n```';
      }
    }

    send({
      method: 'session/update',
      params: {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: responseText }
        }
      }
    });

    send({
      id,
      result: {
        stopReason: 'end_turn',
        usage: { inputTokens: 120, outputTokens: 45, cachedTokens: 20 }
      }
    });
  }
});
