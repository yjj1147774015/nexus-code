#!/usr/bin/env node
import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DESKTOP_DIR = join(ROOT, 'apps', 'desktop');
const BUNDLE_DIR = join(DESKTOP_DIR, 'bundle');
const WEB_DIST = join(ROOT, 'apps', 'web', 'dist');

rmSync(BUNDLE_DIR, { recursive: true, force: true });
mkdirSync(BUNDLE_DIR, { recursive: true });

await Promise.all([
  build({
    entryPoints: [join(DESKTOP_DIR, 'src', 'main.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: join(BUNDLE_DIR, 'main.cjs'),
    external: ['electron', 'node:sqlite'],
    sourcemap: false
  }),
  build({
    entryPoints: [join(DESKTOP_DIR, 'src', 'preload.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: join(BUNDLE_DIR, 'preload.cjs'),
    external: ['electron'],
    sourcemap: false
  }),
  build({
    entryPoints: [join(ROOT, 'packages', 'mcp-bridge', 'src', 'mcp-stdio-server.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    outfile: join(BUNDLE_DIR, 'mcp-stdio-server.cjs'),
    sourcemap: false
  })
]);

if (existsSync(WEB_DIST)) {
  cpSync(WEB_DIST, join(BUNDLE_DIR, 'web'), { recursive: true });
} else {
  throw new Error(`Missing built web assets at ${WEB_DIST}. Run pnpm --filter @nexuscode/web build first.`);
}

console.log(`Built desktop bundle at ${BUNDLE_DIR}`);
