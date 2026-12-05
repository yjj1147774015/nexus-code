import {
  applyChineseGatewayEnv,
  applyProxyEnv,
  getNexusHome,
  hydrateGuiPath,
  ManagedProcess,
  mergePlatformEnv,
  resolveExecutableLaunch
} from '@nexuscode/platform';
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const tempDirs: string[] = [];
function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexus-plat-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('@nexuscode/platform', () => {
  it('resolves platform-aware NEXUS_HOME paths', () => {
    expect(getNexusHome({ env: { NEXUS_HOME: '/custom/nexus' }, platform: 'darwin' })).toContain('nexus');
    expect(
      getNexusHome({ env: {}, platform: 'darwin', homeDir: '/Users/alice' })
    ).toBe(posix.join('/Users/alice', 'Library', 'Application Support', 'NexusCode'));
    expect(
      getNexusHome({
        env: { LOCALAPPDATA: 'C:\\Users\\Alice\\AppData\\Local' },
        platform: 'win32',
        homeDir: 'C:\\Users\\Alice'
      })
    ).toBe(win32.join('C:\\Users\\Alice\\AppData\\Local', 'NexusCode'));
  });

  it('deduplicates case-insensitive env keys on win32 and injects proxy/gateway vars', () => {
    const merged = mergePlatformEnv(
      { Path: 'C:\\Windows\\System32', http_proxy: 'http://old:1' },
      { PATH: 'C:\\Tools;C:\\Windows\\System32', HTTP_PROXY: 'http://127.0.0.1:7897' },
      'win32'
    );
    expect(merged.Path).toBeUndefined();
    expect(merged.http_proxy).toBeUndefined();
    expect(merged.PATH).toBe('C:\\Tools;C:\\Windows\\System32');
    expect(merged.HTTP_PROXY).toBe('http://127.0.0.1:7897');

    const withProxy = applyProxyEnv(merged, 'http://127.0.0.1:7897', 'win32');
    expect(withProxy.HTTPS_PROXY).toBe('http://127.0.0.1:7897');

    const withCn = applyChineseGatewayEnv(withProxy, {
      gatewayPreset: 'aliyun-dashscope',
      apiKey: 'sk-test-123',
      modelOverride: 'qwen3-coder-plus',
      platform: 'win32'
    });
    expect(withCn.DASHSCOPE_API_KEY).toBe('sk-test-123');
    expect(withCn.ANTHROPIC_BASE_URL).toBe('https://dashscope.aliyuncs.com/apps/anthropic');
    expect(withCn.OPENAI_BASE_URL).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1');
    expect(withCn.ANTHROPIC_MODEL).toBe('qwen3-coder-plus');
  });

  it('wraps non-executable symlinked .js CLIs (dsh pattern) with Node.js and executes cleanly', async () => {
    const dir = makeTempDir();
    const targetScript = join(dir, 'bin.js');
    writeFileSync(targetScript, 'console.log("WRAPPER_OK:" + process.argv.slice(2).join(","));\n', 'utf8');
    if (process.platform !== 'win32') {
      chmodSync(targetScript, 0o644); // intentionally NOT +x
    }

    const linkPath = join(dir, 'dsh');
    try {
      symlinkSync(targetScript, linkPath);
    } catch {
      // On Windows without symlink privilege, test direct targetScript resolution
    }

    const candidate = process.platform === 'win32' ? targetScript : linkPath;
    const resolution = resolveExecutableLaunch(candidate, ['--profile', 'acp']);
    expect(resolution.requiresNodeWrapper).toBe(true);
    expect(resolution.args[0]).toContain('bin.js');

    const proc = new ManagedProcess({
      command: resolution.command,
      args: resolution.args,
      cwd: dir,
      env: hydrateGuiPath(process.env)
    });
    const out: string[] = [];
    proc.on('stdoutLine', (l: string) => out.push(l));
    const exit = await proc.waitForExit();
    expect(exit.exitCode).toBe(0);
    expect(out.join('\n')).toContain('WRAPPER_OK:--profile,acp');
  });
});
