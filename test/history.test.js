import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHistory } from '../src/history.js';

const NOW = 1_800_000_000;
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'holocron-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  return path.join(dir, 'history.db');
};

test('averages, peaks and gaps', (t) => {
  const history = createHistory(temp(t));
  for (let m = 0; m < 10; m++) history.add(NOW - 3600 + m * 60, [['', 'cpu', m], ['ollama', 'memory', 100], ['', 'temperature', undefined]]);
  history.add(NOW, [['', 'cpu', 50]]);
  const hour = history.read('', '1h', NOW);
  assert.equal(hour.metrics.cpu.length, 11);
  assert.equal(hour.metrics.temperature, undefined);
  assert.deepEqual(hour.metrics.cpu.at(-1), [NOW, 50, 50]);
  const day = history.read('', '24h', NOW);
  assert.deepEqual(day.metrics.cpu, [[NOW - 3600, 2, 4], [NOW - 3300, 7, 9], [NOW, 50, 50]]);
  assert.deepEqual(Object.keys(history.read('ollama', '1h', NOW).metrics), ['memory']);
  assert.deepEqual(history.read("x' OR 1=1", '1h', NOW).metrics, {});
  history.close();
});

test('survives a restart and forgets after 30 days', (t) => {
  const file = temp(t);
  let history = createHistory(file);
  history.add(NOW - 31 * 86400, [['', 'cpu', 1]]);
  history.add(NOW - 86400, [['', 'cpu', 2]]);
  history.close();
  history = createHistory(file);
  history.add(NOW, [['', 'cpu', 3]]);
  assert.equal(history.read('', '30d', NOW).metrics.cpu.length, 2);
  assert.equal(history.read('', '30d', NOW - 5 * 86400).metrics.cpu, undefined);
  history.close();
});

test('a damaged file does not stop Holocron', (t) => {
  const file = temp(t);
  fs.writeFileSync(file, 'this is not a database '.repeat(500));
  const history = createHistory(file);
  history.add(NOW, [['', 'cpu', 3]]);
  assert.equal(history.read('', '1h', NOW).metrics.cpu.length, 1);
  assert.ok(fs.existsSync(`${file}.broken`));
  history.close();
});
