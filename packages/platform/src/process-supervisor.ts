import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface SpawnManagedOptions {
  command: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  shell?: boolean;
  timeoutMs?: number;
}

export interface ProcessExitResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
}

export async function killProcessTree(
  pid: number | undefined,
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  if (!pid || pid <= 0) return;
  if (platform === 'win32') {
    try {
      await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        timeout: 5000
      });
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // already dead
      }
    }
    return;
  }

  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return;
    }
  }

  await new Promise((r) => setTimeout(r, 800));
  try {
    process.kill(-pid, 0);
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // exited cleanly
    }
  }
}

export class ManagedProcess extends EventEmitter {
  public readonly child: ChildProcess;
  private stdoutBuf = '';
  private stderrBuf = '';
  private timedOut = false;
  private timeoutHandle: NodeJS.Timeout | null = null;
  private readonly exitPromise: Promise<ProcessExitResult>;

  constructor(private readonly options: SpawnManagedOptions) {
    super();
    const isWin = process.platform === 'win32';
    this.child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      shell: Boolean(options.shell),
      detached: !isWin,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    if (options.timeoutMs && options.timeoutMs > 0) {
      this.timeoutHandle = setTimeout(() => {
        this.timedOut = true;
        void this.kill();
      }, options.timeoutMs);
    }

    this.child.stdout?.on('data', (chunk: Buffer) => {
      this.stdoutBuf += chunk.toString('utf8');
      const lines = this.stdoutBuf.split(/\r?\n/);
      this.stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        this.emit('stdoutLine', line);
      }
    });

    this.child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrBuf += chunk.toString('utf8');
      const lines = this.stderrBuf.split(/\r?\n/);
      this.stderrBuf = lines.pop() ?? '';
      for (const line of lines) {
        this.emit('stderrLine', line);
      }
    });

    this.exitPromise = new Promise<ProcessExitResult>((resolve) => {
      this.child.once('error', (err) => {
        if (this.timeoutHandle) clearTimeout(this.timeoutHandle);
        this.emit('stderrLine', err.message);
        resolve({ exitCode: 1, signal: null, timedOut: this.timedOut });
      });

      this.child.once('close', (code, signal) => {
        if (this.timeoutHandle) clearTimeout(this.timeoutHandle);
        if (this.stdoutBuf.length > 0) {
          this.emit('stdoutLine', this.stdoutBuf);
          this.stdoutBuf = '';
        }
        if (this.stderrBuf.length > 0) {
          this.emit('stderrLine', this.stderrBuf);
          this.stderrBuf = '';
        }
        resolve({ exitCode: code, signal, timedOut: this.timedOut });
      });
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  writeLine(line: string): void {
    if (this.child.stdin && !this.child.stdin.destroyed) {
      this.child.stdin.write(line.endsWith('\n') ? line : `${line}\n`);
    }
  }

  endInput(): void {
    if (this.child.stdin && !this.child.stdin.destroyed) {
      this.child.stdin.end();
    }
  }

  async kill(): Promise<void> {
    await killProcessTree(this.child.pid);
  }

  waitForExit(): Promise<ProcessExitResult> {
    return this.exitPromise;
  }
}

export async function execShellCapture(
  commandLine: string,
  options: { cwd: string; env?: Record<string, string>; timeoutMs?: number }
): Promise<{ exitCode: number; stdout: string; stderr: string; timedOut: boolean }> {
  const isWin = process.platform === 'win32';
  const shellCmd = isWin ? 'cmd.exe' : '/bin/sh';
  const shellArgs = isWin ? ['/d', '/s', '/c', commandLine] : ['-c', commandLine];

  const proc = new ManagedProcess({
    command: shellCmd,
    args: shellArgs,
    cwd: options.cwd,
    env: options.env,
    timeoutMs: options.timeoutMs ?? 120000
  });

  const outLines: string[] = [];
  const errLines: string[] = [];
  proc.on('stdoutLine', (l: string) => outLines.push(l));
  proc.on('stderrLine', (l: string) => errLines.push(l));

  const result = await proc.waitForExit();
  return {
    exitCode: result.exitCode ?? (result.timedOut ? 124 : 1),
    stdout: outLines.join('\n'),
    stderr: errLines.join('\n'),
    timedOut: result.timedOut
  };
}
