#!/usr/bin/env node
import { discoverAllProviders, getNexusHome } from '@nexuscode/platform';
import { execFile } from 'node:child_process';
import { networkInterfaces } from 'node:os';
import { startNexusServer } from './server.js';

function parseFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  const prefix = `${flag}=`;
  const hit = args.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function openBrowser(url: string): void {
  if (process.platform === 'darwin') {
    execFile('open', [url], () => {});
  } else if (process.platform === 'win32') {
    execFile('cmd.exe', ['/c', 'start', '', url], { windowsHide: true }, () => {});
  } else {
    execFile('xdg-open', [url], () => {});
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0] && !args[0].startsWith('-') ? args[0] : 'start';

  if (command === 'doctor') {
    const jsonMode = args.includes('--json');
    const results = await discoverAllProviders();
    if (jsonMode) {
      console.log(JSON.stringify({ nexusHome: getNexusHome(), providers: results }, null, 2));
      return;
    }
    console.log(`NexusCode Doctor (${process.platform}/${process.arch})`);
    console.log(`NEXUS_HOME: ${getNexusHome()}\n`);
    for (const p of results) {
      const status = p.installed ? 'INSTALLED' : 'MISSING  ';
      const version = p.version ? `(${p.version})` : '';
      const profiles = p.discoveredProfiles.length > 0 ? ` | profiles: ${p.discoveredProfiles.length}` : '';
      console.log(
        `[${status}] ${p.providerId.padEnd(13)} ${p.transport.padEnd(19)} ${p.executablePath ?? '-'}${version ? ' ' + version : ''}${profiles}`
      );
    }
    return;
  }

  const host = parseFlag(args, '--host') ?? (command === 'pair' ? '0.0.0.0' : '127.0.0.1');
  const port = Number(parseFlag(args, '--port') ?? process.env.NEXUS_PORT ?? '4399');
  const requireAuth = args.includes('--auth') || host === '0.0.0.0' || command === 'pair';

  const instance = await startNexusServer({ host, port, requireAuth });
  const localUrl = `http://127.0.0.1:${instance.port}/`;
  console.log(`NexusCode server listening on ${host}:${instance.port}`);
  console.log(`Local UI: ${localUrl}`);

  if (requireAuth) {
    const nets = networkInterfaces();
    for (const list of Object.values(nets)) {
      for (const info of list ?? []) {
        if (info.family === 'IPv4' && !info.internal) {
          console.log(`Mobile / Remote Pairing URL: http://${info.address}:${instance.port}/?token=${instance.authToken}`);
        }
      }
    }
  }

  if (command === 'start' && !args.includes('--no-open')) {
    openBrowser(localUrl);
  }

  const shutdown = async () => {
    await instance.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
