import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseNotification, findCause, createBackrest, failedReports } from '../src/backrest.js';
import { pickState } from '../src/docker-proxy.js';
import { cleanSettings, createSettings } from '../src/settings.js';

// The texts Backrest v1.15.1 builds in (internal/orchestrator/tasks/hookvars.go).
const failed = `
Backrest Error
Task: backup for plan "documents" at 2027-01-01T16:00:03+01:00
Event: snapshot error
Repo: nas-backup
Error: command "restic backup" failed: exit status 1
Output:
Fatal: unable to open config file: Head "http://vampy:secret@100.1.2.3:8000/vampy/config": dial tcp: connectex: timed out

`;
const good = `
Backrest Snapshot Notification
Task: backup for plan "documents" at 2027-01-01T16:00:03+01:00
Event: snapshot success
Snapshot: abcd

Overview:
- Data added: 1.000 MB
`;

test('reads the standard text of Backrest', () => {
  const r = parseNotification({ title: 'Laptop', message: failed });
  assert.deepEqual([r.source, r.task, r.result], ['Laptop', 'backup for plan "documents"', 'failed']);
  assert.match(r.error, /^command "restic backup" failed[\s\S]*timed out$/);
  assert.doesNotMatch(r.error, /secret/);
  assert.equal(findCause(r.error).short, 'no connection to the backup server');
  assert.deepEqual(parseNotification({ title: 'Backrest Event', message: good }), {
    source: '', task: 'backup for plan "documents"', event: 'snapshot success', result: 'ok', error: null,
  });
  assert.equal(parseNotification({ message: good.replace('success', 'warning') }).result, 'warning');
  assert.equal(parseNotification({ message: good.replace('success', 'start') }).result, 'info');
  for (const bad of [{}, { message: 'hello' }, { message: 5 }]) assert.throws(() => parseNotification(bad), { status: 400 });
});

test('typical errors are explained', () => {
  for (const [error, expected] of [
    ['Fatal: unable to create lock in backend: repository is already locked exclusively by PID 5', /locked/],
    ['Fatal: wrong password or no key found', /password/],
    ['unexpected HTTP response (401): 401 Unauthorized', /login/],
    ['unexpected HTTP response (403): 403 Forbidden', /refused/],
    ['error: CreateFile C:\\x: The system cannot find the path specified.', /folder/],
    ['read C:\\x: The process cannot access the file because it is being used by another process.', /files/],
  ]) assert.match(findCause(error).short, expected, error);
  assert.equal(findCause('something new'), null);
  assert.equal(findCause(null), null);
});

test('only with the right token, and the newest result counts', async (t) => {
  t.mock.method(console, 'error', () => {});
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-'));
  t.after(() => fs.rm(dir, { recursive: true }));
  const token = 'a-long-secret-token';
  const backrest = createBackrest(path.join(dir, 'b.json'), token);
  await assert.rejects(backrest.receive('wrong', { message: failed }), { status: 401 });
  await assert.rejects(backrest.receive(null, { message: failed }), { status: 401 });
  await assert.rejects(createBackrest(path.join(dir, 'c.json'), 'short').receive('short', {}), { status: 403 });
  await backrest.receive(token, { title: 'Laptop', message: failed });
  await backrest.receive(token, { title: 'PC', message: good });
  let list = await backrest.list();
  assert.equal(failedReports(list, 0).length, 1);
  assert.equal(failedReports(list, Date.now()).length, 0, 'a newer backup settles it');
  await backrest.receive(token, { title: 'Laptop', message: good });
  list = await backrest.list();
  assert.equal(list.length, 2);
  assert.equal(failedReports(list, 0).length, 0);
});

test('the proxy gives away no passwords of a container', () => {
  const state = pickState({
    Config: { Env: ['PASSWORD=secret'] }, RestartCount: 2, State: { ExitCode: 1, OOMKilled: false, Error: '', FinishedAt: '0001-01-01T00:00:00Z' },
  });
  assert.deepEqual(state, { exitCode: 1, oomKilled: false, error: null, finishedAt: null, restarts: 2, healthOutput: null });
});

test('settings: defaults from the config, then what was chosen', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-'));
  t.after(() => fs.rm(dir, { recursive: true }));
  const settings = createSettings(path.join(dir, 's.json'));
  const config = { alerts: { backups: false, serviceMinutes: 10 }, services: { ollama: { alerts: false }, mdwiki: {} } };
  const first = await settings.read(config);
  assert.deepEqual(first, { raid: true, services: true, backups: false, reminders: true, recovery: true, serviceMinutes: 10, muted: ['service/ollama'] });
  await settings.write({ ...first, raid: false, muted: [], evil: 1 });
  assert.deepEqual(await settings.read(config), { ...first, raid: false, muted: [] });
  for (const bad of [null, { ...first, raid: 'x' }, { ...first, serviceMinutes: 0 }, { ...first, muted: ['x'] }, { ...first, muted: 'x' }]) {
    assert.throws(() => cleanSettings(bad), { status: 400 });
  }
});
