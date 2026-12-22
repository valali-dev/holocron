import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { findProblems, updateMemory, createAlerts } from '../src/alerts.js';

const raid = (state, working = 1) => ({ raid: [{ name: 'md0', state, expected: 2, working, failed: state === 'degraded' ? ['sdb'] : [] }] });
const service = (state, more) => ({ id: 'mdwiki', name: 'Grimoire', state, ...more });
const fine = { host: raid('ok', 2), services: [service('running')], backups: [] };

// Runs one check per entry, a minute apart, and returns what was sent.
function play(states, { memory = { open: {} }, start = 1000, settings, minutes = 1 } = {}) {
  return states.map((state, i) => updateMemory(memory, findProblems({ ...fine, ...state }, ['mdwiki'], settings), start + i * minutes * 60));
}

test('RAID: at once, on every change, and when it is over', () => {
  const bad = { host: raid('degraded') };
  assert.deepEqual(play([{}, bad, bad, { host: raid('rebuilding') }, { host: raid('checking', 2) }, {}]), [
    [], ['🔴 RAID md0 is degraded: 1 of 2 disks working. Failed: sdb'], [],
    ['🔴 RAID md0 is rebuilding: 1 of 2 disks working'], ['🟢 RAID md0 is fine again'], [],
  ]);
});

test('RAID: a vanished or unknown array is never "fine again"', () => {
  const sent = play([{ host: raid('degraded') }, { host: { raid: null } }, { host: { raid: [] } }, { host: { raid: [] } }]);
  assert.deepEqual(sent.slice(1), [[], ['🔴 RAID: no array found'], []]);
});

test('a reminder once a day', () => {
  const sent = play(Array(50).fill({ host: raid('degraded') }), { minutes: 60 }).flat();
  assert.equal(sent.length, 3);
  assert.match(sent[1], /^🔴 Still a problem: RAID md0/);
});

test('services: a short stumble is ignored, a crash loop is reported once', () => {
  const crash = { services: [service('crashed')] };
  const loop = { services: [service('restarting')] };
  assert.deepEqual(play([crash, {}, {}, {}, {}, {}, {}, {}, crash, {}]).flat(), []);
  const memory = { open: {} };
  assert.deepEqual(play([loop, {}, loop, {}, loop, loop, {}, loop, {}, loop], { memory }).flat(), ['🔴 Grimoire keeps restarting']);
  assert.deepEqual(play([{}, {}, {}, {}, {}, {}], { memory, start: 1600 }).flat(), ['🟢 Grimoire is fine again']);
});

test('services: not when stopped, switched off or never seen running', () => {
  const problems = (s, seen = ['mdwiki'], settings) => findProblems({ services: [s] }, seen, settings).services.length;
  assert.equal(problems(service('crashed')), 1);
  assert.equal(problems(service('stopped')), 0);
  assert.equal(problems(service('crashed', { alerts: false })), 0);
  assert.equal(problems(service('crashed'), []), 0);
  assert.equal(problems(service('crashed'), ['mdwiki'], { services: false }), 0);
});

test('a night without power does not count as waiting time', () => {
  const memory = { open: {} };
  const crash = { services: [service('crashed')] };
  play([crash], { memory });
  assert.deepEqual(play([crash, crash], { memory, start: 36000 }).flat(), []);
});

test('backups, without the name of the user', () => {
  const backup = { id: 'restic/vampy', name: 'restic (vampy)', group: 'restic', state: 'old', days: 7 };
  assert.deepEqual(play([{ backups: [backup] }, { backups: null }, {}]), [
    ['🔴 Backup restic is older than 7 days'], [], ['🟢 Backup restic is fine again'],
  ]);
});

test('a failed message is sent again, a restart sends nothing twice', async (t) => {
  t.mock.method(console, 'error', () => {});
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-')), 'alerts.json');
  t.after(() => fs.rm(path.dirname(file), { recursive: true }));
  const sent = [];
  let online = false;
  const send = async (text) => {
    if (!online) throw new Error('offline');
    sent.push(text);
  };
  const bad = { ...fine, host: raid('degraded') };
  const alerts = createAlerts(file, send);
  await alerts.check(bad);
  assert.equal(alerts.state().error, 'offline');
  online = true;
  await alerts.check(bad);
  await alerts.check(bad);
  await createAlerts(file, send).check(bad);
  assert.equal(sent.length, 1);
  assert.equal(alerts.state().error, null);
  assert.equal(await alerts.test(), true);
  assert.equal(await alerts.test(), false);
  await createAlerts(file, null).check(bad); // not set up
});
