import type { ProviderId, TokenUsage } from '@nexuscode/contracts';
import {
  discoverProviderBinaryPath,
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

export class ClaudeStreamDriver implements ProviderDriver {
  readonly supportedProviders: readonly ProviderId[] = ['claude', 'minimax'];

  async runTurn(req: ProviderTurnRequest, cb: ProviderTurnCallbacks): Promise<ProviderTurnResult> {
    const env = buildSlotProcessEnv(req.slot);
    const args: string[] = [
      '-p',
      '--verbose',
      '--output-format',
      'stream-json',
      '--include-partial-messages'
    ];

    if (req.permissionMode === 'full-access' || req.permissionMode === 'auto') {
      args.push('--permission-mode', 'bypassPermissions');
    } else if (req.permissionMode === 'accept-edits') {
      args.push('--permission-mode', 'acceptEdits');
    } else {
      args.push('--permission-mode', 'default');
    }

    if (req.model && req.model !== 'default') {
      args.push('--model', req.model);
    }
    if (req.nativeSessionId) {
      args.push('--resume', req.nativeSessionId);
    }
    if (req.mcpInjection?.cliArgs.length) {
      args.push(...req.mcpInjection.cliArgs);
    }

    args.push(req.prompt);

    let resolution;
    if (req.slot.customCommand?.trim()) {
      resolution = resolveExecutableLaunch(req.slot.customCommand.trim(), args, { env });
    } else {
      const discovered = discoverProviderBinaryPath('claude', { env });
      if (!discovered.executablePath) {
        throw new Error('Claude Code CLI ("claude") not found on PATH.');
      }
      resolution = resolveExecutableLaunch(discovered.executablePath, args, { env });
    }

    const proc = new ManagedProcess({
      command: resolution.command,
      args: resolution.args,
      cwd: req.cwd,
      env: mergePlatformEnv(env, resolution.extraEnv),
      shell: resolution.useShellWrapper
    });

    let thoughtText = '';
    let finalText = '';
    let sessionId = req.nativeSessionId;
    let usage: TokenUsage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
    const stderrLines: string[] = [];

    proc.on('stderrLine', (line: string) => stderrLines.push(line));
    proc.on('stdoutLine', (line: string) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(trimmed) as Record<string, unknown>;
      } catch {
        return;
      }

      if (typeof ev.session_id === 'string') {
        sessionId = ev.session_id;
      }

      const type = String(ev.type ?? '');
      if (type === 'stream_event') {
        const inner = (ev.event ?? {}) as Record<string, unknown>;
        if (inner.type === 'content_block_delta') {
          const delta = (inner.delta ?? {}) as Record<string, unknown>;
          if (delta.type === 'text_delta' && typeof delta.text === 'string') {
            finalText += delta.text;
            cb.onDelta(delta.text);
          } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string') {
            thoughtText += delta.thinking;
            cb.onThought(delta.thinking);
          }
        }
      } else if (type === 'assistant') {
        const message = (ev.message ?? {}) as Record<string, unknown>;
        const content = Array.isArray(message.content) ? message.content : [];
        for (const block of content) {
          const b = block as Record<string, unknown>;
          if (b.type === 'tool_use') {
            cb.onToolCall({
              toolCallId: String(b.id ?? 'tool'),
              toolName: String(b.name ?? 'tool'),
              title: String(b.name ?? 'Tool'),
              status: 'running',
              input: b.input
            });
          } else if (b.type === 'text' && typeof b.text === 'string' && !finalText) {
            finalText = b.text;
            cb.onDelta(b.text);
          }
        }
      } else if (type === 'user') {
        const message = (ev.message ?? {}) as Record<string, unknown>;
        const content = Array.isArray(message.content) ? message.content : [];
        for (const block of content) {
          const b = block as Record<string, unknown>;
          if (b.type === 'tool_result') {
            cb.onToolResult({
              toolCallId: String(b.tool_use_id ?? 'tool'),
              toolName: 'tool',
              isError: Boolean(b.is_error),
              output: typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')
            });
          }
        }
      } else if (type === 'result') {
        if (typeof ev.result === 'string' && !finalText) {
          finalText = ev.result;
          cb.onDelta(ev.result);
        }
        const u = (ev.usage ?? {}) as Record<string, unknown>;
        usage = {
          inputTokens: Number(u.input_tokens ?? 0),
          outputTokens: Number(u.output_tokens ?? 0),
          cachedTokens: Number(u.cache_read_input_tokens ?? 0),
          costUsd: typeof ev.total_cost_usd === 'number' ? ev.total_cost_usd : undefined
        };
        cb.onUsage(usage);
      }
    });

    const onAbort = () => {
      void proc.kill();
    };
    req.abortSignal.addEventListener('abort', onAbort, { once: true });

    try {
      const exit = await proc.waitForExit();
      if (exit.exitCode !== 0) {
        const errDetail = stderrLines.slice(-8).join('\n') || `Claude CLI exited with code ${exit.exitCode}`;
        throw new Error(errDetail);
      }
      return {
        finalText,
        thoughtText,
        usage,
        nativeSessionId: sessionId,
        transport: 'claude-stream-json'
      };
    } finally {
      req.abortSignal.removeEventListener('abort', onAbort);
    }
  }
}
