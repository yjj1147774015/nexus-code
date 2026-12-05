import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'bundle', 'release', '.git', '.nexus']);

const FORBIDDEN_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: 'Personal home path', regex: /\/Users\/macbook/i },
  { name: 'OpenAI/Anthropic sk- key', regex: /\bsk-(?:proj-|ant-)[A-Za-z0-9_-]{16,}\b/ },
  { name: 'GitHub PAT', regex: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: 'Private key block', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ }
];

function walkFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, out);
    } else if (st.isFile() && /\.(ts|tsx|js|mjs|cjs|json|yml|yaml|md|sh|ps1|html|css)$/i.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

describe('Secret & Personal Path Hygiene', () => {
  it('contains zero leaked tokens, keys, or personal host paths in tracked files', () => {
    const files = walkFiles(ROOT);
    const violations: string[] = [];

    for (const file of files) {
      const rel = relative(ROOT, file);
      if (rel === join('tests', 'secret-hygiene.test.ts')) continue;
      const content = readFileSync(file, 'utf8');
      for (const pat of FORBIDDEN_PATTERNS) {
        if (pat.regex.test(content)) {
          violations.push(`${rel}: matched ${pat.name}`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
