import type { ProviderId } from '@nexuscode/contracts';
import { AcpStdioDriver } from './acp-driver.js';
import { AntigravityDriver, PtyCliDriver } from './agy-connect-driver.js';
import { ClaudeStreamDriver } from './claude-driver.js';
import { CodexDriver } from './codex-driver.js';
import type { ProviderDriver, ProviderTurnRequest } from './driver-types.js';

export class DriverRegistry {
  private readonly acp = new AcpStdioDriver();
  private readonly codex = new CodexDriver();
  private readonly claude = new ClaudeStreamDriver();
  private readonly antigravity = new AntigravityDriver();
  private readonly pty = new PtyCliDriver();

  resolveDriver(req: Pick<ProviderTurnRequest, 'providerId' | 'slot'>): ProviderDriver {
    const { providerId, slot } = req;

    // Allow slots with custom ACP commands or Chinese gateways on Claude-compatible transport
    if (slot.envOverrides.NEXUS_FORCE_TRANSPORT === 'acp-stdio') {
      return this.acp;
    }

    if (providerId === 'codex') return this.codex;
    if (providerId === 'claude' || providerId === 'minimax') return this.claude;
    if (providerId === 'antigravity') return this.antigravity;
    if (providerId === 'zcode' && (slot.gatewayPreset === 'zhipu-bigmodel' || slot.apiBaseUrl) && !slot.customCommand) {
      // If zcode binary isn't used, Claude driver can talk directly to BigModel's Anthropic-compatible API
      return this.acp;
    }
    if (providerId === 'doubao-trae') {
      if (slot.gatewayPreset === 'volcengine-doubao' && !slot.customCommand) {
        return this.claude;
      }
      return this.pty;
    }
    return this.acp;
  }

  getAllProviders(): ProviderId[] {
    return [
      'codex',
      'claude',
      'antigravity',
      'dsh',
      'kimi',
      'qwen-code',
      'codebuddy',
      'zcode',
      'minimax',
      'doubao-trae',
      'custom-acp'
    ];
  }
}
