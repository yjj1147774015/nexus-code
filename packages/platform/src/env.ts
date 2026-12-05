import { CHINESE_GATEWAY_PRESETS, type ChineseGatewayId } from '@nexuscode/contracts';
import { delimiter, join } from 'node:path';
import { getHomeDir } from './paths.js';

export function getPathEnvKey(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform
): string {
  if (platform !== 'win32') return 'PATH';
  const existing = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
  return existing ?? 'Path';
}

export function mergePlatformEnv(
  baseEnv: Record<string, string | undefined>,
  overrides: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform
): Record<string, string> {
  const result: Record<string, string> = {};
  const keyLookup = new Map<string, string>();

  const setKey = (rawKey: string, rawValue: string | undefined) => {
    const canonical = platform === 'win32' ? rawKey.toUpperCase() : rawKey;
    const prevKey = keyLookup.get(canonical);
    if (prevKey && prevKey !== rawKey) {
      delete result[prevKey];
    }
    if (rawValue === undefined) {
      if (prevKey) {
        delete result[prevKey];
      }
      keyLookup.delete(canonical);
      return;
    }
    keyLookup.set(canonical, rawKey);
    result[rawKey] = rawValue;
  };

  for (const [k, v] of Object.entries(baseEnv)) {
    if (v !== undefined) setKey(k, v);
  }
  for (const [k, v] of Object.entries(overrides)) {
    setKey(k, v);
  }
  return result;
}

export function hydrateGuiPath(
  baseEnv: Record<string, string | undefined>,
  platform: NodeJS.Platform = process.platform,
  homeDir = getHomeDir({ env: baseEnv, platform })
): Record<string, string> {
  const pathKey = getPathEnvKey(baseEnv, platform);
  const currentPath = baseEnv[pathKey] ?? '';
  const sep = platform === 'win32' ? ';' : delimiter;
  const existingParts = currentPath.split(sep).filter(Boolean);

  const extraDirs: string[] =
    platform === 'win32'
      ? [
          join(homeDir, '.local', 'bin'),
          join(homeDir, '.kimi-code', 'bin'),
          join(baseEnv.APPDATA || join(homeDir, 'AppData', 'Roaming'), 'npm'),
          join(baseEnv.LOCALAPPDATA || join(homeDir, 'AppData', 'Local'), 'Programs', 'nodejs'),
          'C:\\Program Files\\nodejs',
          'C:\\Program Files\\Git\\cmd'
        ]
      : [
          '/opt/homebrew/bin',
          '/usr/local/bin',
          join(homeDir, '.local', 'bin'),
          join(homeDir, '.kimi-code', 'bin'),
          join(homeDir, '.npm-global', 'bin'),
          '/Applications/Antigravity.app/Contents/Resources/bin',
          '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin'
        ];

  const seen = new Set(
    existingParts.map((p) => (platform === 'win32' ? p.toLowerCase() : p))
  );
  const merged = [...existingParts];
  for (const dir of extraDirs) {
    const key = platform === 'win32' ? dir.toLowerCase() : dir;
    if (!seen.has(key)) {
      seen.add(key);
      merged.push(dir);
    }
  }

  return mergePlatformEnv(baseEnv, { [pathKey]: merged.join(sep) }, platform);
}

export function applyProxyEnv(
  env: Record<string, string>,
  proxyUrl: string | null | undefined,
  platform: NodeJS.Platform = process.platform
): Record<string, string> {
  const trimmed = proxyUrl?.trim();
  if (!trimmed) return env;
  const scrubbed =
    platform === 'win32'
      ? mergePlatformEnv(env, { http_proxy: undefined, https_proxy: undefined, all_proxy: undefined }, platform)
      : env;
  return mergePlatformEnv(
    scrubbed,
    {
      HTTP_PROXY: trimmed,
      HTTPS_PROXY: trimmed,
      ALL_PROXY: trimmed,
      ...(platform === 'win32' ? {} : { http_proxy: trimmed, https_proxy: trimmed }),
      NO_PROXY: scrubbed.NO_PROXY || '127.0.0.1,localhost'
    },
    platform
  );
}

export function applyChineseGatewayEnv(
  env: Record<string, string>,
  options: {
    gatewayPreset?: ChineseGatewayId | null;
    apiBaseUrl?: string | null;
    apiKey?: string | null;
    modelOverride?: string | null;
    platform?: NodeJS.Platform;
  }
): Record<string, string> {
  const platform = options.platform ?? process.platform;
  const overrides: Record<string, string> = {};
  const preset = options.gatewayPreset
    ? CHINESE_GATEWAY_PRESETS.find((p) => p.id === options.gatewayPreset)
    : undefined;

  const openaiBase = options.apiBaseUrl?.trim() || preset?.openaiBaseUrl;
  const anthropicBase = options.apiBaseUrl?.trim() || preset?.anthropicBaseUrl;
  const key = options.apiKey?.trim();

  if (openaiBase) {
    overrides.OPENAI_BASE_URL = openaiBase;
    overrides.OPENAI_API_BASE = openaiBase;
  }
  if (anthropicBase) {
    overrides.ANTHROPIC_BASE_URL = anthropicBase;
  }
  if (key) {
    overrides.OPENAI_API_KEY = key;
    overrides.ANTHROPIC_AUTH_TOKEN = key;
    overrides.ANTHROPIC_API_KEY = key;
    if (preset) {
      for (const envName of preset.apiKeyEnvVars) {
        overrides[envName] = key;
      }
    }
  }
  if (options.modelOverride?.trim()) {
    overrides.ANTHROPIC_MODEL = options.modelOverride.trim();
    overrides.DSH_MODEL = options.modelOverride.trim();
  }

  return mergePlatformEnv(env, overrides, platform);
}
