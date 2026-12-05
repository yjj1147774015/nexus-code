import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import type { PermissionMode, ProviderId } from '@nexuscode/contracts';
import {
  discoverProviderBinaryPath,
  execShellCapture,
  ManagedProcess,
  mergePlatformEnv,
  resolveExecutableLaunch
} from '@nexuscode/platform';
import {
  buildSlotProcessEnv,
  type ProviderDriver,
  type ProviderTurnCallbacks,
  type ProviderTurnRequest,
  type ProviderTurnResult
} from './driver-types.js';
import { ACP_LAUNCH_SPECS } from './launch-specs.js';

interface JsonRpcMsg {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { code?: number; message?: string; data?: unknown };
}

function shouldAutoApprove(
  permissionMode: PermissionMode,
  toolName: string
): boolean {
  if (permissionMode === 'full-access' || permissionMode === 'auto') {
    return true;
  }
  if (permissionMode === 'accept-edits') {
    const lower = toolName.toLowerCase();
    return (
      lower.includes('edit') ||
      lower.includes('write') ||
      lower.includes('read') ||
      lower.includes('search') ||
      lower.includes('list')
    );
  }
  return false;
}

export class AcpStdioDriver implements ProviderDriver {
  readonly supportedProviders: readonly ProviderId[] = [
    'dsh',
    'kimi',
    'qwen-code',
    'codebuddy',
    'zcode',
    'antigravity',
    'custom-acp'
  ];

  async runTurn(req: ProviderTurnRequest, cb: ProviderTurnCallbacks): Promise<ProviderTurnResult> {
    const spec = ACP_LAUNCH_SPECS[req.providerId];
    if (!spec) {
      throw new Error(`No ACP launch spec registered for provider: ${req.providerId}`);
    }

    const baseEnv = mergePlatformEnv(buildSlotProcessEnv(req.slot), spec.staticEnv);
    const specArgs = req.slot.customArgs.length > 0
      ? req.slot.customArgs
      : await spec.buildArgs({
          slot: req.slot,
          permissionMode: req.permissionMode,
          runtimeDir: req.runtimeDir
        });

    let resolution;
    if (req.slot.customCommand?.trim()) {
      resolution = resolveExecutableLaunch(req.slot.customCommand.trim(), specArgs, {
        env: baseEnv
      });
    } else {
      const discovered = discoverProviderBinaryPath(req.providerId, { env: baseEnv });
      if (!discovered.executablePath) {
        throw new Error(
          `Provider CLI "${spec.defaultCommand}" for "${req.providerId}" was not found on PATH. Install it or configure a Custom Command in the slot settings.`
        );
      }
      resolution = resolveExecutableLaunch(discovered.executablePath, specArgs, {
        env: baseEnv
      });
    }

    const finalEnv = mergePlatformEnv(baseEnv, resolution.extraEnv);
    const proc = new ManagedProcess({
      command: resolution.command,
      args: resolution.args,
      cwd: req.cwd,
      env: finalEnv,
      shell: resolution.useShellWrapper
    });

    const stderrLogs: string[] = [];
    proc.on('stderrLine', (line: string) => {
      stderrLogs.push(line);
    });

    let rpcId = 0;
    const pending = new Map<
      number,
      { resolve: (res: Record<string, unknown>) => void; reject: (err: Error) => void }
    >();
    const terminalOutputs = new Map<string, { output: string; exitCode: number | null }>();

    let exited = false;
    let exitError: Error | null = null;
    void proc.waitForExit().then((res) => {
      exited = true;
      const detail =
        stderrLogs.slice(-10).join('\n').trim() ||
        `ACP process exited prematurely with code ${res.exitCode ?? 1}`;
      exitError = new Error(detail);
      for (const [, p] of pending) {
        p.reject(exitError);
      }
      pending.clear();
    });

    let thoughtText = '';
    let finalText = '';
    let sessionId = req.nativeSessionId;

    const sendRequest = (method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> => {
      if (exited && exitError) {
        return Promise.reject(exitError);
      }
      rpcId += 1;
      const id = rpcId;
      return new Promise((res, rej) => {
        pending.set(id, { resolve: res, reject: rej });
        proc.writeLine(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
      });
    };

    const sendResponse = (id: string | number, result: unknown) => {
      proc.writeLine(JSON.stringify({ jsonrpc: '2.0', id, result }));
    };

    const sendError = (id: string | number, code: number, message: string) => {
      proc.writeLine(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }));
    };

    const handleServerRequest = async (msg: JsonRpcMsg) => {
      const id = msg.id!;
      const method = msg.method!;
      const params = msg.params ?? {};

      try {
        if (method === 'session/request_permission') {
          const toolCall = (params.toolCall ?? {}) as Record<string, unknown>;
          const rawOptions = Array.isArray(params.options)
            ? (params.options as Array<Record<string, unknown>>)
            : [
                { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
                { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' }
              ];
          const toolName = String(toolCall.title || toolCall.kind || toolCall.name || 'tool');
          const options = rawOptions.map((o) => ({
            optionId: String(o.optionId || o.id || 'allow_once'),
            name: String(o.name || o.optionId || 'Allow'),
            kind: String(o.kind || 'allow_once')
          }));

          if (shouldAutoApprove(req.permissionMode, toolName)) {
            const allowOpt = options.find((o) => o.kind.startsWith('allow')) ?? options[0];
            sendResponse(id, {
              outcome: { outcome: 'selected', optionId: allowOpt?.optionId ?? 'allow_once' }
            });
            return;
          }

          const decision = await cb.onPermissionRequest({
            requestId: `perm_${randomUUID().slice(0, 8)}`,
            threadId: req.threadId,
            turnId: req.turnId,
            providerId: req.providerId,
            toolName,
            title: String(toolCall.title || `Approve ${toolName}`),
            description: JSON.stringify(toolCall.rawInput ?? params),
            command: typeof toolCall.command === 'string' ? toolCall.command : null,
            options,
            createdAt: new Date().toISOString()
          });

          if (decision.decision === 'reject') {
            sendResponse(id, { outcome: { outcome: 'cancelled' } });
          } else {
            const targetOpt =
              (decision.decision === 'allow_always'
                ? options.find((o) => o.kind === 'allow_always')
                : options.find((o) => o.kind.startsWith('allow'))) ?? options[0];
            sendResponse(id, {
              outcome: { outcome: 'selected', optionId: targetOpt?.optionId ?? 'allow_once' }
            });
          }
          return;
        }

        if (method === 'fs/read_text_file') {
          const targetPath = String(params.path ?? '');
          const abs = isAbsolute(targetPath) ? targetPath : resolve(req.cwd, targetPath);
          const content = await readFile(abs, 'utf8');
          sendResponse(id, { content });
          return;
        }

        if (method === 'fs/write_text_file') {
          const targetPath = String(params.path ?? '');
          const abs = isAbsolute(targetPath) ? targetPath : resolve(req.cwd, targetPath);
          await writeFile(abs, String(params.content ?? ''), 'utf8');
          sendResponse(id, {});
          return;
        }

        if (method === 'terminal/create') {
          const cmd = String(params.command ?? '');
          const args = Array.isArray(params.args) ? params.args.map(String) : [];
          const fullCmd = args.length > 0 ? `${cmd} ${args.join(' ')}` : cmd;
          const termId = `term_${randomUUID().slice(0, 6)}`;
          const res = await execShellCapture(fullCmd, {
            cwd: String(params.cwd || req.cwd),
            env: finalEnv
          });
          terminalOutputs.set(termId, {
            output: [res.stdout, res.stderr].filter(Boolean).join('\n'),
            exitCode: res.exitCode
          });
          sendResponse(id, { terminalId: termId });
          return;
        }

        if (method === 'terminal/output') {
          const term = terminalOutputs.get(String(params.terminalId ?? ''));
          sendResponse(id, {
            output: term?.output ?? '',
            truncated: false,
            exitStatus: term ? { exitCode: term.exitCode ?? 0 } : null
          });
          return;
        }

        if (method === 'terminal/wait_for_exit') {
          const term = terminalOutputs.get(String(params.terminalId ?? ''));
          sendResponse(id, { exitCode: term?.exitCode ?? 0 });
          return;
        }

        if (method === 'terminal/release' || method === 'terminal/kill') {
          terminalOutputs.delete(String(params.terminalId ?? ''));
          sendResponse(id, {});
          return;
        }

        sendError(id, -32601, `Unsupported ACP client method: ${method}`);
      } catch (err) {
        sendError(id, -32000, err instanceof Error ? err.message : String(err));
      }
    };

    const handleNotification = (msg: JsonRpcMsg) => {
      if (msg.method !== 'session/update') return;
      const update = (msg.params?.update ?? msg.params ?? {}) as Record<string, unknown>;
      const sessionUpdateType = String(update.sessionUpdate ?? update.type ?? '');

      if (sessionUpdateType === 'agent_thought_chunk') {
        const content = update.content as { text?: string } | undefined;
        const text = String(content?.text ?? update.text ?? '');
        if (text) {
          thoughtText += text;
          cb.onThought(text);
        }
      } else if (sessionUpdateType === 'agent_message_chunk') {
        const content = update.content as { text?: string } | undefined;
        const text = String(content?.text ?? update.text ?? '');
        if (text) {
          finalText += text;
          cb.onDelta(text);
        }
      } else if (sessionUpdateType === 'tool_call') {
        cb.onToolCall({
          toolCallId: String(update.toolCallId ?? randomUUID().slice(0, 8)),
          toolName: String(update.kind ?? update.title ?? 'tool'),
          title: String(update.title ?? update.kind ?? 'Tool Call'),
          status: 'running',
          input: update.rawInput
        });
      } else if (sessionUpdateType === 'tool_call_update') {
        const statusRaw = String(update.status ?? 'completed');
        const isError = statusRaw === 'failed' || statusRaw === 'error';
        const contentArr = Array.isArray(update.content) ? update.content : [];
        const output = contentArr
          .map((c) => {
            const obj = c as { content?: { text?: string }; text?: string };
            return obj.content?.text ?? obj.text ?? '';
          })
          .filter(Boolean)
          .join('\n');
        cb.onToolResult({
          toolCallId: String(update.toolCallId ?? 'unknown'),
          toolName: String(update.title ?? 'tool'),
          isError,
          output: output || statusRaw
        });
      }
    };

    proc.on('stdoutLine', (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      let msg: JsonRpcMsg;
      try {
        msg = JSON.parse(trimmed) as JsonRpcMsg;
      } catch {
        return;
      }

      if (msg.id !== undefined && !msg.method) {
        const entry = pending.get(Number(msg.id));
        if (entry) {
          pending.delete(Number(msg.id));
          if (msg.error) {
            entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          } else {
            entry.resolve(msg.result ?? {});
          }
        }
        return;
      }

      if (msg.id !== undefined && msg.method) {
        void handleServerRequest(msg);
        return;
      }

      if (msg.method) {
        handleNotification(msg);
      }
    });

    const onAbort = () => {
      if (sessionId) {
        proc.writeLine(
          JSON.stringify({
            jsonrpc: '2.0',
            method: 'session/cancel',
            params: { sessionId }
          })
        );
      }
      void proc.kill();
    };
    req.abortSignal.addEventListener('abort', onAbort, { once: true });

    try {
      await sendRequest('initialize', {
        protocolVersion: 1,
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
          terminal: true
        },
        clientInfo: { name: 'NexusCode', version: '1.0.0' }
      });

      const mcpServers = req.mcpInjection?.acpMcpServers ?? [];
      if (sessionId && spec.supportsResume) {
        try {
          await sendRequest('session/load', { sessionId, cwd: req.cwd, mcpServers });
        } catch {
          const created = await sendRequest('session/new', { cwd: req.cwd, mcpServers });
          sessionId = String(created.sessionId ?? '');
        }
      } else {
        const created = await sendRequest('session/new', { cwd: req.cwd, mcpServers });
        sessionId = String(created.sessionId ?? '');
      }

      const modeValue = spec.permissionModeMap[req.permissionMode];
      if (sessionId && modeValue) {
        try {
          await sendRequest('session/set_mode', { sessionId, modeId: modeValue });
        } catch {
          // Optional capability on some ACP agents
        }
      }

      const promptResult = await sendRequest('session/prompt', {
        sessionId,
        prompt: [{ type: 'text', text: req.prompt }],
        ...(req.model && req.model !== 'default' ? { model: req.model } : {})
      });

      const usageRaw = (promptResult.usage ?? {}) as Record<string, unknown>;
      const usage = {
        inputTokens: Number(usageRaw.inputTokens ?? usageRaw.input_tokens ?? 0),
        outputTokens: Number(usageRaw.outputTokens ?? usageRaw.output_tokens ?? 0),
        cachedTokens: Number(usageRaw.cachedTokens ?? usageRaw.cached_tokens ?? 0)
      };
      cb.onUsage(usage);

      if (!finalText && typeof promptResult.text === 'string') {
        finalText = promptResult.text;
      }

      return {
        finalText,
        thoughtText,
        usage,
        nativeSessionId: sessionId,
        transport: 'acp-stdio'
      };
    } catch (err) {
      const stderrSummary = stderrLogs.slice(-10).join('\n');
      const baseMsg = err instanceof Error ? err.message : String(err);
      throw new Error(stderrSummary ? `${baseMsg}\n${stderrSummary}` : baseMsg);
    } finally {
      req.abortSignal.removeEventListener('abort', onAbort);
      proc.endInput();
      await proc.kill();
    }
  }
}
