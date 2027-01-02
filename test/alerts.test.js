import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAlerts, emptyMemory, updateMemory } from '../src/alerts.js';
import { findProblems } from '../src/problems.js';

const raid = (state, working = 1) => ({ raid: [{ name: 'md0', state, expected: 2, working, failed: state === 'degraded' ? ['sdb'] : [] }] });
const service = (state, more) => ({ id: 'mdwiki', name: 'Grimoire', state, ...more });
const fine = { host: raid('ok', 2), services: [service('running')], backups: [], reports: [] };
const backup = { id: 'restic/vampy', kind: 'restic', name: 'restic (vampy)', group: 'restic', state: 'old', days: 7, count: 1, last: 1 };

// Runs one check per entry, a minute apart, and returns what was sent.
function play(states, { memory = emptyMemory(), start = 1000, settings, minutes = 1 } = {}) {
  return states.map((state, i) => {
    memory.outbox = [];
    updateMemory(memory, findProblems({ ...fine, ...state }, ['mdwiki']), start + i * minutes * 60, settings);
    return memory.outbox;
  });
}

test('RAID: at once, on every change, and when it is over', () => {
  const bad = { host: raid('degraded') };
  const memory = emptyMemory();
  assert.deepEqual(play([{}, bad, bad, { host: raid('rebuilding') }, { host: raid('checking', 2) }, {}], { memory }), [
    [], ['🔴 RAID md0 is degraded: 1 of 2 disks working. Failed: sdb'], [],
    ['🔴 RAID md0 is rebuilding: 1 of 2 disks working'], ['🟢 RAID md0 is fine again'], [],
  ]);
  assert.equal(memory.log.length, 1);
  assert.deepEqual([memory.log[0].start, memory.log[0].end], [1060, 1240]);
});

test('RAID: a vanished or unknown array is never "fine again"', () => {
  const sent = play([{ host: raid('degraded') }, { host: { raid: null } }, { host: { raid: [] } }, { host: { raid: [] } }]);
  assert.deepEqual(sent.slice(1), [[], ['🔴 RAID: no array found'], []]);
});

test('a reminder once a day, unless switched off', () => {
  const states = Array(50).fill({ host: raid('degraded') });
  const sent = play(states, { minutes: 60 }).flat();
  assert.equal(sent.length, 3);
  assert.match(sent[1], /^🔴 Still a problem: RAID md0/);
  assert.equal(play(states, { minutes: 60, settings: { reminders: false } }).flat().length, 1);
});

test('services: a short stumble is ignored, a crash loop is reported once', () => {
  const crash = { services: [service('crashed')] };
  const loop = { services: [service('restarting')] };
  const memory = emptyMemory();
  assert.deepEqual(play([crash, {}, {}, {}, {}, {}, {}, {}, crash, {}], { memory }).flat(), []);
  assert.equal(memory.log.length, 0);
  const second = emptyMemory();
  assert.deepEqual(play([loop, {}, loop, {}, loop, loop, {}, loop, {}, loop], { memory: second }).flat(), ['🔴 Grimoire keeps restarting']);
  assert.deepEqual(play([{}, {}, {}, {}, {}, {}], { memory: second, start: 1600 }).flat(), ['🟢 Grimoire is fine again']);
});

test('services: not when stopped or never seen running', () => {
  const problems = (s, seen = ['mdwiki']) => findProblems({ services: [s] }, seen).services.length;
  assert.equal(problems(service('crashed')), 1);
  assert.equal(problems(service('stopped')), 0);
  assert.equal(problems(service('crashed'), []), 0);
});

test('services: the report explains the reason', () => {
  const reason = { exitCode: 137, oomKilled: true, error: null, finishedAt: null, restarts: 3, healthOutput: null };
  const [p] = findProblems({ services: [service('crashed', { reason })] }, ['mdwiki']).services;
  assert.equal(p.text, 'Grimoire has crashed: out of memory');
  assert.deepEqual(p.details, ['It needed more memory than was available, so Linux stopped it.', 'Restarts so far: 3']);
  assert.equal(p.command, 'docker logs --tail 50 mdwiki');
});

test('what is switched off is not sent, but still in the log', () => {
  const states = [{ host: raid('degraded'), backups: [backup] }, {}];
  for (const settings of [{ raid: false, backups: false }, { raid: false, muted: ['backup/restic'] }]) {
    const memory = emptyMemory();
    assert.deepEqual(play(states, { memory, settings }).flat(), []);
    assert.equal(memory.log.length, 2);
    assert.ok(memory.log.every((r) => r.end === 1060));
  }
  const sent = play(states, { settings: { recovery: false, muted: ['backup/restic'] } }).flat();
  assert.deepEqual(sent, ['🔴 RAID md0 is degraded: 1 of 2 disks working. Failed: sdb']);
});

test('switched on again, a lasting problem is sent', () => {
  const memory = emptyMemory();
  const bad = [{ host: raid('degraded') }];
  play(bad, { memory, settings: { raid: false } });
  assert.equal(play(bad, { memory, start: 1060 }).flat().length, 1);
});

test('a night without power does not count as waiting time', () => {
  const memory = emptyMemory();
  const crash = { services: [service('crashed')] };
  play([crash], { memory });
  assert.deepEqual(play([crash, crash], { memory, start: 36000 }).flat(), []);
});

test('backups, without the name of the user', () => {
  assert.deepEqual(play([{ backups: [backup] }, { backups: null }, {}]), [
    ['🔴 Backup restic is older than 7 days'], [], ['🟢 Backup restic is fine again'],
  ]);
});

test('Backrest: every failed run is sent, the error text stays on the page', () => {
  const report = (at) => ({ source: 'Laptop', task: 'backup for plan "x"', at, error: 'C:\\Users\\me: dial tcp', cause: { short: 'no connection', hint: 'Check it.' } });
  const memory = emptyMemory();
  const line = '🔴 Backup restic (Laptop) failed: no connection';
  assert.deepEqual(play([{ reports: [report(1)] }, { reports: [report(1)] }, { reports: [report(2)] }, { reports: null }, {}], { memory }), [
    [line], [], [line], [], ['🟢 Backup restic (Laptop) is fine again'],
  ]);
  assert.match(memory.log[0].details.join(), /dial tcp/);
});

test('the memory of the previous version is continued', () => {
  const memory = { ...emptyMemory(), checked: 940, open: { 'raid/md0': { kind: 'raid', since: 500, sent: 500, name: 'RAID md0', state: 'degraded', lastBad: 940 } } };
  assert.deepEqual(play([{ host: raid('degraded') }, {}], { memory }), [[], ['🟢 RAID md0 is fine again']]);
  assert.deepEqual([memory.log[0].start, memory.log[0].end], [500, 1060]);
});

test('messages wait while Telegram cannot be reached, a restart sends nothing twice', async (t) => {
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
  await alerts.check(fine);
  online = true;
  await createAlerts(file, send).check(fine);
  assert.equal(sent.length, 1);
  assert.match(sent[0], /🔴 RAID md0 is degraded.*\n🟢 RAID md0 is fine again/);
  const again = createAlerts(file, send);
  await again.check(bad);
  await again.check(bad);
  await createAlerts(file, send).check(bad);
  assert.equal(sent.length, 2);
  await again.clearLog();
  assert.deepEqual((await again.reports()).map((r) => r.end), [null]);
  assert.equal(await again.test(), true);
  assert.equal(await again.test(), false);
});

test('without Telegram only the log is kept', async (t) => {
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-')), 'alerts.json');
  t.after(() => fs.rm(path.dirname(file), { recursive: true }));
  const alerts = createAlerts(file, null);
  await alerts.check({ ...fine, host: raid('degraded') });
  const [report] = await alerts.reports();
  assert.match((await alerts.report(report.id)).command, /mdadm --detail \/dev\/md0/);
  const sent = [];
  await createAlerts(file, async (text) => sent.push(text)).check({ ...fine, host: raid('degraded') });
  assert.equal(sent.length, 1, 'sent as soon as Telegram is set up');
});
