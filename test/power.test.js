import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createPower } from '../src/power.js';

async function setup(t, options) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-'));
  t.after(() => fs.rm(dir, { recursive: true }));
  t.mock.method(console, 'error', () => {});
  const file = path.join(dir, 'poweroff.request');
  return { file, power: createPower({ pin: '482913', file, waitMs: 700, ...options }) };
}
const exists = (file) => fs.stat(file).then(() => true, () => false);

test('the right PIN leaves a request and waits for the service', async (t) => {
  const { file, power } = await setup(t);
  const answer = power.request('482913');
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(await exists(file));
  await assert.rejects(power.request('482913'), { status: 409 });
  await fs.rm(file);
  assert.deepEqual(await answer, {});
});

test('without the service the request does not stay behind', async (t) => {
  const { file, power } = await setup(t);
  await assert.rejects(power.request('482913'), { status: 503 });
  assert.equal(await exists(file), false);
});

test('wrong PINs never leave a request and lock after five', async (t) => {
  const { file, power } = await setup(t);
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  for (const pin of ['1', undefined, 482913, ['482913']]) await assert.rejects(power.request(pin), { status: 403 });
  await assert.rejects(power.request('000000'), { status: 429 });
  await assert.rejects(power.request('482913'), /15 min/);
  assert.equal(await exists(file), false);
  t.mock.timers.tick(15 * 60000);
  await assert.rejects(power.request('0'), { status: 403 });
});

test('no PIN or a weak one means no power off', async (t) => {
  for (const pin of [undefined, '', '1234', 'abcdef']) {
    const { power } = await setup(t, { pin });
    assert.equal(power.ready, false);
    await assert.rejects(power.request(pin), /not set up/);
  }
});
