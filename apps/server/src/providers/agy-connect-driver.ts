import type { ProviderId } from '@nexuscode/contracts';
import {
  discoverProviderBinaryPath,
  ManagedProcess,
  mergePlatformEnv,
  resolveExecutableLaunch
} from '@nexuscode/platform';
import { AcpStdioDriver } from './acp-driver.js';
import {
  buildSlotProcessEnv,
  type ProviderDriver,
  type ProviderTurnCallbacks,
  type ProviderTurnRequest,
  type ProviderTurnResult
} from './driver-types.js';

export class AntigravityDriver implements ProviderDriver {
  readonly supportedProviders: readonly ProviderId[] = ['antigravity'];
  private readonly acpDriver = new AcpStdioDriver();

  async runTurn(req: ProviderTurnRequest, cb: ProviderTurnCallbacks): Promise<ProviderTurnResult> {
    const env = buildSlotProcessEnv(req.slot);
    const lsAddress = env.ANTIGRAVITY_LS_ADDRESS?.trim();
    const csrfToken = env.ANTIGRAVITY_CSRF_TOKEN?.trim();
    const preferHttp = req.slot.envOverrides.AGY_TRANSPORT === 'connect-http';

    if (lsAddress && csrfToken && (preferHttp || !discoverProviderBinaryPath('antigravity', { env }).executablePath)) {
      const res = await fetch(`http://${lsAddress}/product.v1.ConversationService/CreateConversation`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Connect-Protocol-Version': '1',
          'x-antigravity-csrf-token': csrfToken
        },
        body: JSON.stringify({
          title: `NexusCode ${req.threadId}`,
          model: req.model !== 'default' ? req.model : undefined,
          prompt: [{ text: req.prompt }]
        }),
        signal: req.abortSignal
      });
      if (!res.ok) {
        throw new Error(`Antigravity ConversationService HTTP ${res.status}: ${await res.text()}`);
      }
      const data = (await res.json()) as { conversationId?: string; id?: string };
      const convId = data.conversationId || data.id || null;
      const summary = `Dispatched task to local Antigravity Language Server conversation ${convId ?? '(created)'}.`;
      cb.onDelta(summary);
      return {
        finalText: summary,
        thoughtText: '',
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
        nativeSessionId: convId,
        transport: 'agy-connect-http'
      };
    }

    return this.acpDriver.runTurn(req, cb);
  }
}

export class PtyCliDriver implements ProviderDriver {
  readonly supportedProviders: readonly ProviderId[] = ['doubao-trae'];

  async runTurn(req: ProviderTurnRequest, cb: ProviderTurnCallbacks): Promise<ProviderTurnResult> {
    const env = buildSlotProcessEnv(req.slot);
    const customCmd = req.slot.customCommand?.trim();

    if (!customCmd) {
      const discovered = discoverProviderBinaryPath(req.providerId, { env });
      if (!discovered.executablePath) {
        throw new Error(
          `CLI for "${req.providerId}" not found. Configure Custom Command or use DSH/Claude with a Volcengine Ark / Doubao gateway preset.`
        );
      }
      const resolution = resolveExecutableLaunch(
        discovered.executablePath,
        [...req.slot.customArgs, req.prompt],
        { env }
      );
      return this.executeCli(resolution.command, resolution.args, req, mergePlatformEnv(env, resolution.extraEnv), resolution.useShellWrapper, cb);
    }

    const resolution = resolveExecutableLaunch(customCmd, [...req.slot.customArgs, req.prompt], { env });
    return this.executeCli(
      resolution.command,
      resolution.args,
      req,
      mergePlatformEnv(env, resolution.extraEnv),
      resolution.useShellWrapper,
      cb
    );
  }

  private async executeCli(
    command: string,
    args: string[],
    req: ProviderTurnRequest,
    env: Record<string, string>,
    shell: boolean,
    cb: ProviderTurnCallbacks
  ): Promise<ProviderTurnResult> {
    const proc = new ManagedProcess({
      command,
      args,
      cwd: req.cwd,
      env,
      shell
    });
    const out: string[] = [];
    const err: string[] = [];
    proc.on('stdoutLine', (line: string) => {
      out.push(line);
      cb.onDelta(`${line}\n`);
    });
    proc.on('stderrLine', (line: string) => err.push(line));

    const onAbort = () => {
      void proc.kill();
    };
    req.abortSignal.addEventListener('abort', onAbort, { once: true });

    try {
      const res = await proc.waitForExit();
      if (res.exitCode !== 0) {
        throw new Error(err.slice(-8).join('\n') || `CLI exited with code ${res.exitCode}`);
      }
      return {
        finalText: out.join('\n'),
        thoughtText: '',
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0 },
        nativeSessionId: null,
        transport: 'pty-cli'
      };
    } finally {
      req.abortSignal.removeEventListener('abort', onAbort);
    }
  }
}
