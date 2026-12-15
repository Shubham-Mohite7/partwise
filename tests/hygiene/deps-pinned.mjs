#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 nimbarkparam
// deps-pinned: every npm project in the repo pins exact versions and keeps its lockfile in step.
//
// Usage: node tests/hygiene/deps-pinned.mjs [root]
//   root is the folder to check. It defaults to the repo root, found from this file's own location; a self-test
//   can pass a scratch copy instead.
//   node tests/hygiene/deps-pinned.mjs --self-test  build made-up projects in a temp folder and verify each check
//
// It walks the root (skipping node_modules, .git and build output, and never following a symlink) and reads every
// package.json it finds. One that declares anything in dependencies, devDependencies, optionalDependencies or
// overrides fails unless:
//   1. every version is exact: x.y.z with an optional prerelease or build tag. No ^, ~, range, x, *, dist-tag, URL,
//      git, file or alias spec. Override values, nested ones included, follow the same rule.
//   2. a package-lock.json sits beside it, with lockfileVersion 2 or 3.
//   3. the lockfile's root entry (packages[""]) lists the same dependencies at the same versions.
//   4. the version the lockfile installs for each direct dependency (packages["node_modules/<name>"]) is the pin.
// A package.json that declares no dependencies needs no lockfile.
//
// Pins are enforced here rather than through npm's save-exact setting, so a range left behind by a plain
// `npm install <pkg>` fails this check. Add packages with `npm install --save-exact <pkg>@<version>`.
//
// Node built-ins only. It reads files under the root and nothing else. Prints PASS or FAIL with the reasons and
// exits 0 or 1.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DEP_FIELDS = ['dependencies', 'devDependencies', 'optionalDependencies'];
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', 'out', 'coverage']);
// Build output found by its path from the root: the dashboard's Vite outDir.
const SKIP_PATHS = new Set(['dashboard/app']);
// The exact-version grammar from semver.org: x.y.z, then an optional -prerelease and an optional +build tag.
const EXACT = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-(0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(\.(0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*)?(\+[0-9a-zA-Z-]+(\.[0-9a-zA-Z-]+)*)?$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const show = (v) => (v === undefined ? 'missing' : JSON.stringify(v));

const SELF = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(SELF), '..', '..');

// Collect package.json paths (root-relative, forward slashes) in a stable order.
function walk(dir, rel, out, problems) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    problems.push(`${rel || '.'}: cannot list the folder (${e.code || e.message})`);
    return;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !SKIP_PATHS.has(childRel)) walk(path.join(dir, e.name), childRel, out, problems);
    } else if (e.isFile() && e.name === 'package.json') {
      out.push(childRel);
    }
  }
}

function readJson(root, rel) {
  let text;
  try {
    text = fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
  } catch (e) {
    return { error: `${rel}: cannot read it (${e.code || e.message})` };
  }
  try {
    return { value: JSON.parse(text.replace(/^﻿/, '')) };
  } catch (e) {
    return { error: `${rel}: not valid JSON (${e.message})` };
  }
}

function checkOverrides(node, where, rel, problems) {
  for (const [key, val] of Object.entries(node)) {
    const at = `${where}[${show(key)}]`;
    if (isObj(val)) checkOverrides(val, at, rel, problems);
    else if (typeof val !== 'string' || !EXACT.test(val)) problems.push(`${rel}: ${at} is ${show(val)}, not an exact version (x.y.z)`);
  }
}

// Returns the number of direct dependencies, or -1 when the package.json declares nothing to pin.
function checkProject(root, rel, pkg, problems) {
  for (const f of [...DEP_FIELDS, 'overrides']) {
    if (pkg[f] !== undefined && !isObj(pkg[f])) problems.push(`${rel}: ${f} is not an object`);
  }
  const deps = DEP_FIELDS.flatMap((f) => (isObj(pkg[f]) ? Object.entries(pkg[f]).map(([name, spec]) => ({ f, name, spec })) : []));
  const overrides = isObj(pkg.overrides) ? pkg.overrides : {};
  if (deps.length === 0 && Object.keys(overrides).length === 0) return -1;

  for (const d of deps) {
    if (typeof d.spec !== 'string' || !EXACT.test(d.spec)) problems.push(`${rel}: ${d.f}[${show(d.name)}] is ${show(d.spec)}, not an exact version (x.y.z)`);
  }
  checkOverrides(overrides, 'overrides', rel, problems);

  const dir = path.posix.dirname(rel);
  const lockRel = dir === '.' ? 'package-lock.json' : `${dir}/package-lock.json`;
  let st = null;
  try {
    st = fs.lstatSync(path.join(root, ...lockRel.split('/')));
  } catch {
    st = null;
  }
  if (!st) {
    problems.push(`${rel}: no package-lock.json beside it`);
    return deps.length;
  }
  if (!st.isFile()) {
    problems.push(`${lockRel}: not a plain file`);
    return deps.length;
  }
  const lock = readJson(root, lockRel);
  if (lock.error) {
    problems.push(lock.error);
    return deps.length;
  }
  const lv = isObj(lock.value) ? lock.value.lockfileVersion : undefined;
  if (lv !== 2 && lv !== 3) {
    problems.push(`${lockRel}: lockfileVersion is ${show(lv)}, needs 2 or 3`);
    return deps.length;
  }
  const packages = isObj(lock.value.packages) ? lock.value.packages : {};
  const rootEntry = packages[''];
  if (!isObj(rootEntry)) {
    problems.push(`${lockRel}: no root entry (packages[""])`);
    return deps.length;
  }
  for (const f of DEP_FIELDS) {
    const want = isObj(pkg[f]) ? pkg[f] : {};
    const have = isObj(rootEntry[f]) ? rootEntry[f] : {};
    for (const name of new Set([...Object.keys(want), ...Object.keys(have)])) {
      if (want[name] !== have[name]) problems.push(`${lockRel}: root entry ${f}[${show(name)}] is ${show(have[name])} but ${rel} has ${show(want[name])}`);
    }
  }
  for (const d of deps) {
    if (typeof d.spec !== 'string' || !EXACT.test(d.spec)) continue; // already reported above
    const entry = packages[`node_modules/${d.name}`];
    const got = isObj(entry) ? entry.version : undefined;
    if (got !== d.spec) problems.push(`${lockRel}: installs ${d.name} at ${show(got)} but ${rel} pins ${show(d.spec)}`);
  }
  return deps.length;
}

export function scan(root = REPO_ROOT) {
  const problems = [];
  let rootIsDir = false;
  try {
    rootIsDir = fs.statSync(root).isDirectory();
  } catch {
    rootIsDir = false;
  }
  const found = [];
  if (!rootIsDir) problems.push('the root folder does not exist or is not a folder');
  else walk(root, '', found, problems);
  if (rootIsDir && found.length === 0) problems.push('no package.json under the root; is the root right?');

  const checked = [];
  let pinned = 0;
  let noDeps = 0;
  for (const rel of found) {
    const r = readJson(root, rel);
    if (r.error) {
      problems.push(r.error);
      continue;
    }
    if (!isObj(r.value)) {
      problems.push(`${rel}: not a JSON object`);
      continue;
    }
    const n = checkProject(root, rel, r.value, problems);
    if (n < 0) noDeps += 1;
    else {
      checked.push(rel);
      pinned += n;
    }
  }
  return { problems, checked, pinned, noDeps };
}

export function selfTest({ log = console.log } = {}) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-deps-pinned-'));
  let pass = 0;
  let fail = 0;
  const check = (name, ok, detail = '') => {
    ok ? pass++ : fail++;
    log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`);
  };
  const putJson = (dir, rel, data) => {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, JSON.stringify(data, null, 2));
  };
  const makeLock = (rootSpec, installedVer) => ({
    lockfileVersion: 3,
    packages: {
      '': { dependencies: { 'made-up-pkg': rootSpec } },
      'node_modules/made-up-pkg': { version: installedVer },
    },
  });
  try {
    const caretDir = path.join(base, 'caret');
    putJson(caretDir, 'package.json', { name: 'caret-proj', dependencies: { 'made-up-pkg': '^1.2.3' } });
    putJson(caretDir, 'package-lock.json', makeLock('^1.2.3', '1.2.3'));
    const rCaret = scan(caretDir);
    check(
      'caret range fails for not being an exact version',
      rCaret.problems.length === 1 && /not an exact version/.test(rCaret.problems[0]),
      JSON.stringify(rCaret.problems),
    );

    const noLockDir = path.join(base, 'no-lock');
    putJson(noLockDir, 'package.json', { name: 'no-lock-proj', dependencies: { 'made-up-pkg': '1.2.3' } });
    const rNoLock = scan(noLockDir);
    check(
      'missing lockfile fails for missing package-lock.json',
      rNoLock.problems.length === 1 && /no package-lock\.json beside it/.test(rNoLock.problems[0]),
      JSON.stringify(rNoLock.problems),
    );

    const mismatchDir = path.join(base, 'mismatch');
    putJson(mismatchDir, 'package.json', { name: 'mismatch-proj', dependencies: { 'made-up-pkg': '1.2.3' } });
    putJson(mismatchDir, 'package-lock.json', makeLock('1.2.4', '1.2.4'));
    const rMismatch = scan(mismatchDir);
    check(
      'lockfile pinning another version fails for root and install mismatch',
      rMismatch.problems.length === 2 &&
        rMismatch.problems.some((p) => /root entry dependencies\["made-up-pkg"\] is "1\.2\.4" but package\.json has "1\.2\.3"/.test(p)) &&
        rMismatch.problems.some((p) => /installs made-up-pkg at "1\.2\.4" but package\.json pins "1\.2\.3"/.test(p)),
      JSON.stringify(rMismatch.problems),
    );

    const cleanDir = path.join(base, 'clean');
    putJson(cleanDir, 'package.json', { name: 'clean-proj', dependencies: { 'made-up-pkg': '1.2.3' } });
    putJson(cleanDir, 'package-lock.json', makeLock('1.2.3', '1.2.3'));
    const rClean = scan(cleanDir);
    check(
      'clean project passes with 1 pinned dependency',
      rClean.problems.length === 0 && rClean.pinned === 1 && rClean.checked.length === 1,
      JSON.stringify(rClean),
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
  const root = path.resolve(args[0] ?? REPO_ROOT);
  const { problems, checked, pinned, noDeps } = scan(root);
  if (problems.length) {
    console.log(`deps-pinned: FAIL - ${problems.length} problem(s)`);
    for (const p of problems) console.log(`  - ${p}`);
    return 1;
  }
  console.log(`deps-pinned: PASS - ${pinned} direct dependencies pinned to their lockfile versions in ${checked.length} project(s) (${checked.join(', ') || 'none'}); ${noDeps} package.json without dependencies`);
  return 0;
}

const entry = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entry && entry.toLowerCase() === SELF.toLowerCase()) process.exitCode = main(process.argv.slice(2));
