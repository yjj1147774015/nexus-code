import type { AccountSlot } from '@nexuscode/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { AcpStdioDriver } from '../src/providers/acp-driver.js';
import { ACP_LAUNCH_SPECS } from '../src/providers/launch-specs.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FAKE_ACP = join(ROOT, 'tests', 'fixtures', 'fake-acp-agent.mjs');
const tempDirs: string[] = [];

function makeSlot(overrides: Partial<AccountSlot> = {}): AccountSlot {
  const now = new Date().toISOString();
  return {
    id: 'slot_test_1',
    providerId: 'dsh',
    label: 'Test DSH Slot',
    homeDir: null,
    configDirEnvKey: 'DSH_HOME',
    proxyUrl: null,
    apiBaseUrl: null,
    apiKey: null,
    gatewayPreset: null,
    envOverrides: {},
    modelOverride: null,
    customCommand: FAKE_ACP,
    customArgs: [],
    priority: 100,
    enabled: true,
    health: 'healthy',
    cooldownUntil: null,
    lastError: null,
    totalTurns: 0,
    totalTokens: 0,
    discoveredFrom: null,
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('ACP Driver & Chinese/Overseas Launch Specs', () => {
  it('builds isolated launch args for dsh, kimi, qwen-code, codebuddy, and antigravity', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexus-spec-'));
    tempDirs.push(dir);

    const dshArgs = await ACP_LAUNCH_SPECS.dsh!.buildArgs({
      slot: makeSlot({ providerId: 'dsh', modelOverride: 'deepseek-reasoner' }),
      permissionMode: 'auto',
      runtimeDir: dir
    });
    expect(dshArgs).toContain('--profile');
    expect(dshArgs).toContain('acp');
    expect(dshArgs).toContain('--patch');

    expect(await ACP_LAUNCH_SPECS.kimi!.buildArgs({ slot: makeSlot({ providerId: 'kimi' }), permissionMode: 'auto', runtimeDir: dir })).toEqual(['acp']);
    expect(await ACP_LAUNCH_SPECS['qwen-code']!.buildArgs({ slot: makeSlot({ providerId: 'qwen-code' }), permissionMode: 'auto', runtimeDir: dir })).toEqual(['--acp']);
    expect(await ACP_LAUNCH_SPECS.codebuddy!.buildArgs({ slot: makeSlot({ providerId: 'codebuddy' }), permissionMode: 'auto', runtimeDir: dir })).toEqual(['--acp']);

    const agyArgs = await ACP_LAUNCH_SPECS.antigravity!.buildArgs({
      slot: makeSlot({ providerId: 'antigravity', homeDir: join(dir, 'agy-home') }),
      permissionMode: 'auto',
      runtimeDir: dir
    });
    expect(agyArgs).toContain('--gemini-dir');
  });

  it('runs real JSON-RPC 2.0 ACP turn with streaming thoughts, deltas, tool calls, and interactive permissions', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nexus-acp-'));
    tempDirs.push(dir);
    const driver = new AcpStdioDriver();

    let thoughts = '';
    let deltas = '';
    let permissionSeen = false;
    const ctrl = new AbortController();

    const result = await driver.runTurn(
      {
        threadId: 'thr_acp',
        turnId: 'turn_acp',
        providerId: 'dsh',
        slot: makeSlot({ envOverrides: { FAKE_AGENT_MODE: 'permission', FAKE_AGENT_LABEL: 'dsh-test' } }),
        model: 'deepseek-chat',
        prompt: 'WRITE_FILE:hello.txt=world hello',
        cwd: dir,
        permissionMode: 'supervised',
        nativeSessionId: null,
        mcpInjection: null,
        runtimeDir: dir,
        abortSignal: ctrl.signal
      },
      {
        onThought: (t) => {
          thoughts += t;
        },
        onDelta: (d) => {
          deltas += d;
        },
        onToolCall: () => {},
        onToolResult: () => {},
        onPermissionRequest: async (req) => {
          permissionSeen = true;
          expect(req.title).toContain('Run dangerous shell check');
          return { decision: 'allow_once' };
        },
        onUsage: () => {}
      }
    );

    expect(permissionSeen).toBe(true);
    expect(thoughts).toContain('analyzing task');
    expect(deltas).toContain('Completed');
    expect(result.nativeSessionId).toBe('sess_dsh-test_1');
    expect(result.usage.inputTokens).toBe(120);
  });
});
