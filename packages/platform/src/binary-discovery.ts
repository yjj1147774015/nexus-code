import {
  BUILT_IN_PROVIDERS,
  type CreateSlotInput,
  type ProviderDiscoveryResult,
  type ProviderId
} from '@nexuscode/contracts';
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { delimiter, extname, join } from 'node:path';
import { promisify } from 'node:util';
import { getPathEnvKey, hydrateGuiPath } from './env.js';
import { getHomeDir } from './paths.js';

const execFileAsync = promisify(execFile);

export interface LaunchResolution {
  command: string;
  args: string[];
  resolvedExecutablePath: string;
  resolvedTargetPath: string;
  requiresNodeWrapper: boolean;
  useShellWrapper: boolean;
  extraEnv: Record<string, string>;
}

export interface BinaryDiscoveryOptions {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  homeDir?: string;
  nodeBinary?: string;
}

const JS_SCRIPT_EXTENSIONS = new Set(['.js', '.mjs', '.cjs']);
const WINDOWS_SHELL_EXTENSIONS = new Set(['.cmd', '.bat']);

function isReadableFile(filePath: string): boolean {
  try {
    const st = statSync(filePath);
    return st.isFile();
  } catch {
    return false;
  }
}

function isPosixExecutable(filePath: string): boolean {
  try {
    accessSync(filePath, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function providerSearchDirectories(
  providerId: ProviderId,
  platform: NodeJS.Platform,
  homeDir: string,
  env: Record<string, string | undefined>
): string[] {
  const localAppData = env.LOCALAPPDATA?.trim() || join(homeDir, 'AppData', 'Local');
  const programFiles = env.ProgramFiles?.trim() || 'C:\\Program Files';

  if (platform === 'win32') {
    const common = [
      join(homeDir, '.local', 'bin'),
      join(env.APPDATA || join(homeDir, 'AppData', 'Roaming'), 'npm')
    ];
    switch (providerId) {
      case 'dsh':
        return [
          join(localAppData, 'Programs', 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin'),
          join(programFiles, 'DeepSeek Harness', 'resources', 'runtime', 'cli', 'bin'),
          ...common
        ];
      case 'kimi':
        return [join(homeDir, '.kimi-code', 'bin'), ...common];
      case 'qwen-code':
        return [join(localAppData, 'Programs', 'qwen-code', 'bin'), ...common];
      case 'antigravity':
        return [
          join(localAppData, 'Programs', 'Antigravity', 'resources', 'app', 'bin'),
          join(localAppData, 'Programs', 'agy', 'bin'),
          ...common
        ];
      case 'doubao-trae':
        return [join(localAppData, 'Programs', 'Trae', 'resources', 'app', 'bin'), ...common];
      default:
        return common;
    }
  }

  if (platform === 'darwin') {
    const common = [join(homeDir, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin'];
    switch (providerId) {
      case 'dsh':
        return [
          '/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin',
          join(homeDir, 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin'),
          ...common
        ];
      case 'kimi':
        return [join(homeDir, '.kimi-code', 'bin'), ...common];
      case 'antigravity':
        return [
          '/Applications/Antigravity.app/Contents/Resources/bin',
          '/Applications/Antigravity.app/Contents/Resources/app/bin',
          ...common
        ];
      case 'doubao-trae':
        return ['/Applications/Trae.app/Contents/Resources/app/bin', ...common];
      default:
        return common;
    }
  }

  return [join(homeDir, '.local', 'bin'), join(homeDir, '.kimi-code', 'bin'), '/usr/local/bin', '/usr/bin'];
}

export function findExecutableOnPaths(
  commandName: string,
  searchDirs: string[],
  platform: NodeJS.Platform = process.platform,
  env: Record<string, string | undefined> = process.env
): string | null {
  if (!commandName) return null;
  if (commandName.includes('/') || commandName.includes('\\')) {
    return isReadableFile(commandName) ? commandName : null;
  }

  const pathext =
    platform === 'win32'
      ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD;.JS')
          .split(';')
          .map((e) => e.trim())
          .filter(Boolean)
      : [''];

  for (const dir of searchDirs) {
    if (!dir) continue;
    if (platform === 'win32') {
      const hasExt = Boolean(extname(commandName));
      const candidates = hasExt ? [commandName] : ['', ...pathext].map((ext) => `${commandName}${ext}`);
      for (const candidateName of candidates) {
        const full = join(dir, candidateName);
        if (isReadableFile(full)) {
          return full;
        }
      }
    } else {
      const full = join(dir, commandName);
      if (isReadableFile(full)) {
        return full;
      }
    }
  }
  return null;
}

export function resolveNodeBinary(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  explicitNodeBinary?: string
): { command: string; extraEnv: Record<string, string> } {
  if (explicitNodeBinary) {
    return { command: explicitNodeBinary, extraEnv: {} };
  }
  const pathDirs = (env[getPathEnvKey(env, platform)] ?? '')
    .split(platform === 'win32' ? ';' : delimiter)
    .filter(Boolean);
  const systemNode = findExecutableOnPaths('node', pathDirs, platform, env);
  if (systemNode) {
    return { command: systemNode, extraEnv: {} };
  }
  // Inside Electron main process, process.execPath can act as Node via ELECTRON_RUN_AS_NODE=1
  return {
    command: process.execPath,
    extraEnv: process.versions?.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}
  };
}

export function resolveExecutableLaunch(
  executablePath: string,
  args: string[],
  options: BinaryDiscoveryOptions = {}
): LaunchResolution {
  const platform = options.platform ?? process.platform;
  const env = hydrateGuiPath(options.env ?? process.env, platform, options.homeDir);

  let targetPath = executablePath;
  try {
    targetPath = realpathSync(executablePath);
  } catch {
    targetPath = executablePath;
  }

  const targetExt = extname(targetPath).toLowerCase();
  const exeExt = extname(executablePath).toLowerCase();

  // Critical fix for symlinked JS CLIs lacking +x (e.g. ~/.local/bin/dsh -> .../bin.js)
  // or Windows .js targets: always invoke directly via Node without requiring +x.
  const isJsScript = JS_SCRIPT_EXTENSIONS.has(targetExt);
  const lacksExecBit = platform !== 'win32' && !isPosixExecutable(targetPath);

  if (isJsScript && (lacksExecBit || platform === 'win32')) {
    const nodeInfo = resolveNodeBinary(env, platform, options.nodeBinary);
    return {
      command: nodeInfo.command,
      args: [targetPath, ...args],
      resolvedExecutablePath: executablePath,
      resolvedTargetPath: targetPath,
      requiresNodeWrapper: true,
      useShellWrapper: false,
      extraEnv: nodeInfo.extraEnv
    };
  }

  if (isJsScript && isPosixExecutable(targetPath)) {
    // Check if the script has a valid node shebang; if not, wrap with node anyway
    try {
      const firstLine = readFileSync(targetPath, 'utf8').slice(0, 128);
      if (!firstLine.startsWith('#!')) {
        const nodeInfo = resolveNodeBinary(env, platform, options.nodeBinary);
        return {
          command: nodeInfo.command,
          args: [targetPath, ...args],
          resolvedExecutablePath: executablePath,
          resolvedTargetPath: targetPath,
          requiresNodeWrapper: true,
          useShellWrapper: false,
          extraEnv: nodeInfo.extraEnv
        };
      }
    } catch {
      // fall through
    }
  }

  if (platform === 'win32' && WINDOWS_SHELL_EXTENSIONS.has(exeExt)) {
    return {
      command: executablePath,
      args,
      resolvedExecutablePath: executablePath,
      resolvedTargetPath: targetPath,
      requiresNodeWrapper: false,
      useShellWrapper: true,
      extraEnv: {}
    };
  }

  return {
    command: executablePath,
    args,
    resolvedExecutablePath: executablePath,
    resolvedTargetPath: targetPath,
    requiresNodeWrapper: false,
    useShellWrapper: false,
    extraEnv: {}
  };
}

export function discoverProviderBinaryPath(
  providerId: ProviderId,
  options: BinaryDiscoveryOptions = {}
): { executablePath: string | null; resolution: LaunchResolution | null } {
  const catalog = BUILT_IN_PROVIDERS.find((p) => p.id === providerId);
  if (!catalog || !catalog.defaultCommand) {
    return { executablePath: null, resolution: null };
  }

  const platform = options.platform ?? process.platform;
  const homeDir = getHomeDir({ env: options.env, platform, homeDir: options.homeDir });
  const env = hydrateGuiPath(options.env ?? process.env, platform, homeDir);
  const pathKey = getPathEnvKey(env, platform);
  const pathDirs = (env[pathKey] ?? '')
    .split(platform === 'win32' ? ';' : delimiter)
    .filter(Boolean);

  const searchDirs = [
    ...providerSearchDirectories(providerId, platform, homeDir, env),
    ...pathDirs
  ];

  const found = findExecutableOnPaths(catalog.defaultCommand, searchDirs, platform, env);
  if (!found) {
    return { executablePath: null, resolution: null };
  }
  const resolution = resolveExecutableLaunch(found, [], { ...options, env, platform, homeDir });
  return { executablePath: found, resolution };
}

async function probeBinaryVersion(
  resolution: LaunchResolution,
  env: Record<string, string>
): Promise<string | null> {
  try {
    const { stdout, stderr } = await execFileAsync(
      resolution.command,
      [...resolution.args, '--version'],
      {
        env: { ...env, ...resolution.extraEnv },
        timeout: 4000,
        shell: resolution.useShellWrapper
      }
    );
    const combined = `${stdout}\n${stderr}`.trim();
    const firstLine = combined.split(/\r?\n/)[0]?.trim() || null;
    return firstLine ? firstLine.slice(0, 120) : null;
  } catch {
    return null;
  }
}

export function discoverHostProfilesForProvider(
  providerId: ProviderId,
  options: BinaryDiscoveryOptions = {}
): string[] {
  const homeDir = getHomeDir(options);
  const discovered: string[] = [];

  if (providerId === 'claude') {
    const defaultClaude = join(homeDir, '.claude');
    if (existsSync(defaultClaude)) discovered.push(defaultClaude);
    const profilesRoot = join(homeDir, '.claude-profiles');
    if (existsSync(profilesRoot)) {
      try {
        for (const entry of readdirSync(profilesRoot, { withFileTypes: true })) {
          if (entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.includes('backup')) {
            discovered.push(join(profilesRoot, entry.name));
          }
        }
      } catch {
        // ignore unreadable dir
      }
    }
  } else {
    const entry = BUILT_IN_PROVIDERS.find((p) => p.id === providerId);
    if (entry?.defaultHomeSubdir) {
      const candidate = join(homeDir, entry.defaultHomeSubdir);
      if (existsSync(candidate)) discovered.push(candidate);
    }
  }

  return discovered;
}

export async function discoverAllProviders(
  options: BinaryDiscoveryOptions = {}
): Promise<ProviderDiscoveryResult[]> {
  const platform = options.platform ?? process.platform;
  const homeDir = getHomeDir({ ...options, platform });
  const env = hydrateGuiPath(options.env ?? process.env, platform, homeDir);

  const results: ProviderDiscoveryResult[] = [];
  for (const entry of BUILT_IN_PROVIDERS) {
    const { executablePath, resolution } = discoverProviderBinaryPath(entry.id, {
      ...options,
      env,
      platform,
      homeDir
    });
    const profiles = discoverHostProfilesForProvider(entry.id, { ...options, env, platform, homeDir });
    const version = resolution ? await probeBinaryVersion(resolution, env) : null;

    let installed = Boolean(executablePath);
    let resolvedExec = executablePath;
    let transport = entry.preferredTransport;
    let notes: string | null = null;
    if (entry.id === 'antigravity' && env.ANTIGRAVITY_LS_ADDRESS) {
      installed = true;
      if (!resolvedExec) {
        resolvedExec = `connect://${env.ANTIGRAVITY_LS_ADDRESS}`;
        transport = 'agy-connect-http';
      }
      notes = 'Antigravity Language Server detected in environment (Connect HTTP API ready)';
    } else if (entry.id === 'minimax' && !executablePath) {
      notes = 'Runs via Claude/DSH Anthropic-compatible gateway';
    } else if (resolution?.requiresNodeWrapper) {
      notes = 'Resolved JS entrypoint wrapped automatically with Node.js';
    }

    results.push({
      providerId: entry.id,
      displayName: entry.displayName,
      displayNameZh: entry.displayNameZh,
      region: entry.region,
      installed,
      executablePath: resolvedExec,
      resolvedScriptPath: resolution?.requiresNodeWrapper ? resolution.resolvedTargetPath : null,
      requiresNodeWrapper: Boolean(resolution?.requiresNodeWrapper),
      version,
      transport,
      discoveredProfiles: profiles,
      notes
    });
  }
  return results;
}

export function buildAutoDiscoveredSlots(options: BinaryDiscoveryOptions = {}): CreateSlotInput[] {
  const homeDir = getHomeDir(options);
  const slots: CreateSlotInput[] = [];

  for (const entry of BUILT_IN_PROVIDERS) {
    if (entry.id === 'custom-acp') continue;
    const profiles = discoverHostProfilesForProvider(entry.id, options);
    if (profiles.length === 0) {
      continue;
    }
    for (const profilePath of profiles) {
      const folderName = profilePath.split(/[\\/]/).filter(Boolean).pop() || 'default';
      const isMainClaude = entry.id === 'claude' && profilePath === join(homeDir, '.claude');
      const label = isMainClaude
        ? 'Claude Default (~/.claude)'
        : entry.id === 'claude'
          ? `Claude Profile (${folderName})`
          : `${entry.displayName} Default`;
      slots.push({
        providerId: entry.id,
        label,
        homeDir: profilePath,
        configDirEnvKey: entry.configDirEnvKey ?? null,
        priority: isMainClaude ? 50 : 100,
        enabled: true
      });
    }
  }
  return slots;
}
