import type { AccountSlot, PermissionMode, ProviderId } from '@nexuscode/contracts';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface AcpLaunchSpec {
  providerId: ProviderId;
  defaultCommand: string;
  buildArgs(options: {
    slot: AccountSlot;
    permissionMode: PermissionMode;
    runtimeDir: string;
  }): Promise<string[]>;
  staticEnv: Record<string, string>;
  permissionModeMap: Record<PermissionMode, string>;
  supportsResume: boolean;
}

export const ACP_LAUNCH_SPECS: Partial<Record<ProviderId, AcpLaunchSpec>> = {
  dsh: {
    providerId: 'dsh',
    defaultCommand: 'dsh',
    staticEnv: {},
    permissionModeMap: {
      supervised: 'default',
      'accept-edits': 'acceptEdits',
      auto: 'auto',
      'full-access': 'fullAccess'
    },
    supportsResume: true,
    async buildArgs({ slot, runtimeDir }) {
      const args = ['--profile', 'acp'];
      // Optional Cordis patch overlay when using slot-level model or Chinese gateway
      if (slot.apiBaseUrl || slot.gatewayPreset || slot.modelOverride) {
        const patchDir = join(runtimeDir, 'dsh-patches');
        await mkdir(patchDir, { recursive: true });
        const patchPath = join(patchDir, `${slot.id}.patch.json`);
        const overlay: Array<{ id: string; config: Record<string, unknown> }> = [];
        if (slot.modelOverride) {
          overlay.push({
            id: 'model-default',
            config: { model: slot.modelOverride }
          });
        }
        if (overlay.length > 0) {
          await writeFile(patchPath, JSON.stringify(overlay, null, 2), 'utf8');
          args.push('--patch', patchPath);
        }
      }
      return args;
    }
  },
  kimi: {
    providerId: 'kimi',
    defaultCommand: 'kimi',
    staticEnv: { KIMI_CODE_NO_AUTO_UPDATE: '1' },
    permissionModeMap: {
      supervised: 'default',
      'accept-edits': 'yolo',
      auto: 'yolo',
      'full-access': 'auto'
    },
    supportsResume: true,
    async buildArgs() {
      return ['acp'];
    }
  },
  'qwen-code': {
    providerId: 'qwen-code',
    defaultCommand: 'qwen',
    staticEnv: {},
    permissionModeMap: {
      supervised: 'default',
      'accept-edits': 'auto-edit',
      auto: 'auto',
      'full-access': 'yolo'
    },
    supportsResume: true,
    async buildArgs() {
      return ['--acp'];
    }
  },
  codebuddy: {
    providerId: 'codebuddy',
    defaultCommand: 'codebuddy',
    staticEnv: {},
    permissionModeMap: {
      supervised: 'default',
      'accept-edits': 'acceptEdits',
      auto: 'auto',
      'full-access': 'fullAccess'
    },
    supportsResume: true,
    async buildArgs() {
      return ['--acp'];
    }
  },
  zcode: {
    providerId: 'zcode',
    defaultCommand: 'zcode',
    staticEnv: {},
    permissionModeMap: {
      supervised: 'default',
      'accept-edits': 'acceptEdits',
      auto: 'auto',
      'full-access': 'fullAccess'
    },
    supportsResume: true,
    async buildArgs() {
      return ['--acp'];
    }
  },
  antigravity: {
    providerId: 'antigravity',
    defaultCommand: 'agy',
    staticEnv: { AGY_CLI_DISABLE_AUTO_UPDATE: '1' },
    permissionModeMap: {
      supervised: 'default',
      'accept-edits': 'accept-edits',
      auto: 'auto',
      'full-access': 'auto'
    },
    supportsResume: true,
    async buildArgs({ slot }) {
      const args = ['acp'];
      if (slot.homeDir?.trim()) {
        args.push('--gemini-dir', slot.homeDir.trim());
      }
      return args;
    }
  },
  claude: {
    providerId: 'claude',
    defaultCommand: 'claude-agent-acp',
    staticEnv: { CLAUDE_AGENT_ACP_EXPERIMENTAL_V2: '0' },
    permissionModeMap: {
      supervised: 'default',
      'accept-edits': 'acceptEdits',
      auto: 'auto',
      'full-access': 'bypassPermissions'
    },
    supportsResume: true,
    async buildArgs() {
      return [];
    }
  },
  'custom-acp': {
    providerId: 'custom-acp',
    defaultCommand: '',
    staticEnv: {},
    permissionModeMap: {
      supervised: 'default',
      'accept-edits': 'acceptEdits',
      auto: 'auto',
      'full-access': 'auto'
    },
    supportsResume: true,
    async buildArgs({ slot }) {
      return [...slot.customArgs];
    }
  }
};
