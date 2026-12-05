import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { normalize, posix, resolve, win32 } from 'node:path';

export interface NexusPathOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

export function getHomeDir(options: NexusPathOptions = {}): string {
  if (options.homeDir) return options.homeDir;
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  if (platform === 'win32') {
    return env.USERPROFILE || env.HOME || homedir();
  }
  return env.HOME || homedir();
}

export function getNexusHome(options: NexusPathOptions = {}): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const pathMod = platform === 'win32' ? win32 : posix;
  const configured = env.NEXUS_HOME?.trim();
  if (configured) {
    return pathMod.resolve(configured);
  }
  const home = getHomeDir(options);
  if (platform === 'darwin') {
    return pathMod.join(home, 'Library', 'Application Support', 'NexusCode');
  }
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA?.trim() || pathMod.join(home, 'AppData', 'Local');
    return pathMod.join(localAppData, 'NexusCode');
  }
  const xdgData = env.XDG_DATA_HOME?.trim() || pathMod.join(home, '.local', 'share');
  return pathMod.join(xdgData, 'nexuscode');
}

export function resolveRealPathNative(targetPath: string): string {
  const resolved = resolve(targetPath);
  try {
    return realpathSync.native(resolved);
  } catch {
    return normalize(resolved);
  }
}

export function normalizeGitPath(targetPath: string): string {
  return targetPath.replace(/\\/g, '/');
}

export function sanitizeSlug(input: string, maxLength = 48): string {
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return (cleaned || 'task').slice(0, maxLength);
}
