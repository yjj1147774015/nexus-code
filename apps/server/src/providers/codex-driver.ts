import type { ProviderId } from '@nexuscode/contracts';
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

export class CodexDriver implements ProviderDriver {
  readonly supportedProviders: readonly ProviderId[] = ['codex'];

  async runTurn(req: ProviderTurnRequest, cb: ProviderTurnCallbacks): Promise<ProviderTurnResult> {
    const env = buildSlotProcessEnv(req.slot);
    const args: string[] = ['exec', '--json', '-C', req.cwd];

    if (req.permissionMode === 'full-access' || req.permissionMode === 'auto') {
      args.push('--dangerously-bypass-approvals-and-sandbox');
    } else if (req.permissionMode === 'accept-edits') {
      args.push('-s', 'workspace-write');
    } else {
      args.push('-s', 'read-only');
    }

    if (req.model && req.model !== 'default') {
      args.push('-m', req.model);
    }

    if (req.mcpInjection?.cliArgs.length) {
      args.push(...req.mcpInjection.cliArgs);
    }

    if (req.nativeSessionId) {
      args.push('resume', req.nativeSessionId, req.prompt);
    } else {
      args.push(req.prompt);
    }

    let resolution;
    if (req.slot.customCommand?.trim()) {
      resolution = resolveExecutableLaunch(req.slot.customCommand.trim(), args, { env });
    } else {
      const discovered = discoverProviderBinaryPath('codex', { env });
      if (!discovered.executablePath) {
        throw new Error('OpenAI Codex CLI ("codex") not found on PATH.');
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
    let capturedSessionId = req.nativeSessionId;
    let usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };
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

      const type = String(ev.type ?? '');
      if (type === 'thread.started' && typeof ev.thread_id === 'string') {
        capturedSessionId = ev.thread_id;
      } else if (type === 'item.completed' || type === 'item.updated') {
        const item = (ev.item ?? {}) as Record<string, unknown>;
        const itemType = String(item.type ?? '');
        const itemId = String(item.id ?? 'item');
        if (itemType === 'reasoning' && typeof item.text === 'string') {
          thoughtText += `${item.text}\n`;
          cb.onThought(item.text);
        } else if (itemType === 'agent_message' && typeof item.text === 'string') {
          finalText = item.text;
          cb.onDelta(item.text);
        } else if (itemType === 'command_execution') {
          if (type === 'item.updated') {
            cb.onToolCall({
              toolCallId: itemId,
              toolName: 'bash',
              title: String(item.command ?? 'shell command'),
              status: 'running'
            });
          } else {
            cb.onToolResult({
              toolCallId: itemId,
              toolName: 'bash',
              isError: Number(item.exit_code ?? 0) !== 0,
              output: String(item.aggregated_output ?? '')
            });
          }
        } else if (itemType === 'file_change' && type === 'item.completed') {
          cb.onToolResult({
            toolCallId: itemId,
            toolName: 'file_edit',
            isError: false,
            output: JSON.stringify(item.changes ?? [])
          });
        }
      } else if (type === 'turn.completed') {
        const u = (ev.usage ?? {}) as Record<string, unknown>;
        usage = {
          inputTokens: Number(u.input_tokens ?? 0),
          outputTokens: Number(u.output_tokens ?? 0),
          cachedTokens: Number(u.cached_input_tokens ?? 0)
        };
        cb.onUsage(usage);
      } else if (type === 'error' || type === 'turn.failed') {
        const msg = String(ev.message ?? (ev.error as { message?: string } | undefined)?.message ?? '');
        if (msg) stderrLines.push(msg);
      }
    });

    const onAbort = () => {
      void proc.kill();
    };
    req.abortSignal.addEventListener('abort', onAbort, { once: true });

    try {
      const exit = await proc.waitForExit();
      if (exit.exitCode !== 0) {
        const errDetail = stderrLines.slice(-8).join('\n') || `Codex exited with code ${exit.exitCode}`;
        throw new Error(errDetail);
      }
      return {
        finalText,
        thoughtText,
        usage,
        nativeSessionId: capturedSessionId,
        transport: 'codex-json'
      };
    } finally {
      req.abortSignal.removeEventListener('abort', onAbort);
    }
  }
}
