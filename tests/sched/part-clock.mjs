#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 nimbarkparam
// tests/sched/part-clock.mjs: tests activeMinutes in dashboard/lib/vm/part-clock.js.
//
// Run: node tests/sched/part-clock.mjs
// Prints PASS or FAIL per check, then "part-clock: <n> passed, <m> failed"; exits 0 only when no check failed.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { activeMinutes } = await import(pathToFileURL(path.join(ROOT, 'dashboard', 'lib', 'vm', 'part-clock.js')).href);

let pass = 0;
let fail = 0;
function check(name, ok, detail = '') {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `  (${detail})` : ''}`);
}

const ts = (hhmm) => `2026-01-15T${hhmm}:00Z`;
const NOW_STR = ts('12:00');
const NOW_MS = Date.parse(NOW_STR);
const NOW_DATE = new Date(NOW_STR);

const oneWork = activeMinutes([{ kind: 'work', started: ts('10:00'), ended: ts('10:30') }], NOW_STR);
check('one work attempt 10:00 to 10:30 is 30 minutes', oneWork === 30, `got ${oneWork}`);

const overlap = activeMinutes([
  { kind: 'work', started: ts('10:00'), ended: ts('10:30') },
  { kind: 'work', started: ts('10:20'), ended: ts('10:50') },
], NOW_STR);
check('overlapping work attempts count the overlap once (50 minutes)', overlap === 50, `got ${overlap}`);

const contained = activeMinutes([
  { kind: 'work', started: ts('10:00'), ended: ts('11:00') },
  { kind: 'work', started: ts('10:15'), ended: ts('10:30') },
], NOW_STR);
check('contained attempt adds no extra minutes (60 minutes)', contained === 60, `got ${contained}`);

const gap = activeMinutes([
  { kind: 'work', started: ts('10:00'), ended: ts('10:20') },
  { kind: 'work', started: ts('11:00'), ended: ts('11:10') },
], NOW_STR);
check('gap between attempts does not count (30 minutes)', gap === 30, `got ${gap}`);

const noKind = activeMinutes([{ started: ts('10:00'), ended: ts('10:15') }], NOW_STR);
check('attempt with no kind counts as work (15 minutes)', noKind === 15, `got ${noKind}`);

const criticAttempt = [{ kind: 'critic', started: ts('10:00'), ended: ts('10:40') }];
const criticOnWork = activeMinutes(criticAttempt, NOW_STR);
const criticOnCritic = activeMinutes(criticAttempt, NOW_STR, { kind: 'critic' });
check('critic attempt is 0 on the work clock and 40 with kind critic', criticOnWork === 0 && criticOnCritic === 40, `work=${criticOnWork}, critic=${criticOnCritic}`);

const openWork = [{ kind: 'work', started: ts('11:30') }];
const openRunning = activeMinutes(openWork, NOW_STR, { status: 'running' });
const openPaused = activeMinutes(openWork, NOW_STR, { status: 'paused' });
const openNeedsInput = activeMinutes(openWork, NOW_STR, { status: 'needs_input' });
check('open work attempt counts 30 while running, 0 while paused or needs_input', openRunning === 30 && openPaused === 0 && openNeedsInput === 0, `running=${openRunning}, paused=${openPaused}, needs_input=${openNeedsInput}`);

const openCriticReviewing = activeMinutes([{ kind: 'critic', started: ts('11:30') }], NOW_STR, { kind: 'critic', status: 'reviewing' });
const openCriticPaused = activeMinutes([{ kind: 'critic', started: ts('11:30') }], NOW_STR, { kind: 'critic', status: 'paused' });
check('open critic attempt counts 30 while reviewing and 0 while paused', openCriticReviewing === 30 && openCriticPaused === 0, `reviewing=${openCriticReviewing}, paused=${openCriticPaused}`);

const badStart = activeMinutes([
  { kind: 'work', started: 'not-a-date', ended: ts('10:30') },
  { kind: 'work', started: null, ended: ts('10:30') },
], NOW_STR);
check('attempt whose start is not a date is skipped (0 minutes)', badStart === 0, `got ${badStart}`);

const endBeforeStart = activeMinutes([{ kind: 'work', started: ts('10:30'), ended: ts('10:00') }], NOW_STR);
check('attempt ending before start counts 0 minutes', endBeforeStart === 0, `got ${endBeforeStart}`);

const nowAsDate = activeMinutes(openWork, NOW_DATE, { status: 'running' });
const nowAsNumber = activeMinutes(openWork, NOW_MS, { status: 'running' });
const nowAsString = activeMinutes(openWork, NOW_STR, { status: 'running' });
check('now works as Date, number, and string', nowAsDate === 30 && nowAsNumber === 30 && nowAsString === 30, `Date=${nowAsDate}, number=${nowAsNumber}, string=${nowAsString}`);

const emptyInput = activeMinutes(null, NOW_STR) + activeMinutes(undefined, NOW_STR);
check('null or undefined attempts return 0', emptyInput === 0, `got ${emptyInput}`);

console.log(`\npart-clock: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
