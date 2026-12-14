#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 nimbarkparam
// spdx-header: every source file carries its SPDX-License-Identifier: AGPL-3.0-only line at the top.
//
//   node tests/hygiene/spdx-header.mjs [root]      check every source file under root (default: repo root)
//   node tests/hygiene/spdx-header.mjs --self-test plant good, missing, late, shebang and doctype files in a temp
//                                                  folder and pass only when each gets the expected result
//
// Prints one line per failing file (its path, never its text), then one summary line, and exits 0 only when clean.
// Node built-ins and walk from tests/hygiene/no-old-name.mjs: reads files, writes only in its own temp folder during
// --self-test, and starts no process.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_EXIT, REPO_ROOT, walk } from './no-old-name.mjs';

const SELF = fileURLToPath(import.meta.url);
export const SOURCE_EXTS = new Set(['.mjs', '.js', '.cjs', '.ts', '.tsx', '.css', '.html', '.ps1']);
const SPDX_RE = /^\s*(?:\/\/|#|\/\*|<!--)\s*SPDX-License-Identifier:\s*AGPL-3\.0-only(?:\s*(?:\*\/|-->))?\s*$/;
const ALLOW_SECOND_LINE_RE = /^(?:#!|<!doctype\b)/i;

export function hasSpdxHeader(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/, 3);
  const first = lines[0] ?? '';
  const second = lines[1] ?? '';
  if (SPDX_RE.test(first)) return true;
  if (ALLOW_SECOND_LINE_RE.test(first.trimStart()) && SPDX_RE.test(second)) return true;
  return false;
}

export function scan(root = REPO_ROOT) {
  const files = walk(root).filter((rel) => SOURCE_EXTS.has(path.posix.extname(rel).toLowerCase()));
  const misses = [];
  for (const rel of files) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
    } catch {
      misses.push(rel);
      continue;
    }
    if (!hasSpdxHeader(text)) misses.push(rel);
  }
  return { files: files.length, misses };
}

// ---------- the self-test ----------
export function selfTest({ log = console.log } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-spdx-header-'));
  let pass = 0;
  let fail = 0;
  const check = (name, ok, detail = '') => {
    ok ? pass++ : fail++;
    log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`);
  };
  const put = (rel, text) => {
    const full = path.join(base, ...rel.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  };
  try {
    const spdx = '// SPDX-License-Identifier: AGPL-3.0-only';
    put('src/good.mjs', `${spdx}\nexport const x = 1;\n`);
    put('src/missing.mjs', 'export const x = 2;\n');
    put('src/late.mjs', `// note\n// another\n${spdx}\nexport const x = 3;\n`);
    put('bin/cli.mjs', `#!/usr/bin/env node\n${spdx}\nconsole.log('ok');\n`);
    put('web/index.html', `<!doctype html>\n<!-- SPDX-License-Identifier: AGPL-3.0-only -->\n<html></html>\n`);

    const r = scan(base);
    check('good file passes', !r.misses.includes('src/good.mjs'), JSON.stringify(r.misses));
    check('file with no SPDX line fails', r.misses.includes('src/missing.mjs'), JSON.stringify(r.misses));
    check('file with SPDX line too far down fails', r.misses.includes('src/late.mjs'), JSON.stringify(r.misses));
    check('shebang file with SPDX on line 2 passes', !r.misses.includes('bin/cli.mjs'), JSON.stringify(r.misses));
    check('doctype file with SPDX on line 2 passes', !r.misses.includes('web/index.html'), JSON.stringify(r.misses));
    check(
      'exactly the two broken files fail out of 5 scanned',
      r.files === 5 && r.misses.length === 2,
      `${r.files} files, ${JSON.stringify(r.misses)}`,
    );
  } catch (e) {
    check('self-test ran', false, e && e.message ? e.message : String(e));
  } finally {
    try { fs.rmSync(base, { recursive: true, force: true }); } catch {}
  }
  log(`self-test: ${pass} passed, ${fail} failed`);
  return fail === 0;
}

function main(args) {
  if (args.includes('--self-test')) return selfTest() ? 0 : 1;
  const root = args[0] ? path.resolve(args[0]) : REPO_ROOT;
  const r = scan(root);
  for (const m of r.misses) console.log(m);
  console.log(`spdx-header: ${r.misses.length ? 'FAIL' : 'PASS'} - ${r.misses.length} miss(es) in ${r.files} file(s)`);
  return Math.min(r.misses.length, MAX_EXIT);
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry && entry.toLowerCase() === SELF.toLowerCase()) process.exitCode = main(process.argv.slice(2));
