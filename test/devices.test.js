import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cleanDevice, createDeviceStore } from '../src/devices.js';

test('addresses', () => {
  const url = (value) => cleanDevice({ name: 'x', url: value }).url;
  assert.equal(url('192.168.1.1'), 'http://192.168.1.1/');
  assert.equal(url(' router:8080/login '), 'http://router:8080/login');
  assert.equal(url('https://example.com'), 'https://example.com/');
  for (const bad of ['', 'javascript:alert(1)', 'javascript://x%0aalert(1)', 'file:///etc/passwd', 'data:text/html,x', 'http://', 'a b']) {
    assert.throws(() => url(bad), { name: 'Error' }, bad);
  }
  assert.throws(() => cleanDevice({ name: ' ', url: 'a' }), /name/);
  assert.throws(() => cleanDevice({ name: 'x'.repeat(61), url: 'a' }), /too long/);
  assert.throws(() => cleanDevice({ name: {}, url: 'a' }), /text/);
  assert.throws(() => cleanDevice(null), /name/);
});

test('add, edit, delete, also many at once', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-'));
  const store = createDeviceStore(path.join(dir, 'data/devices.json'));
  assert.deepEqual(await store.list(), []);
  const added = await Promise.all([1, 2, 3, 4, 5].map((n) => store.add({ name: `D${n}`, url: `10.0.0.${n}`, id: 'x' })));
  assert.equal((await store.list()).length, 5);
  assert.notEqual(added[0].id, 'x');
  await store.update(added[1].id, { name: 'New', url: '10.0.0.9' });
  await store.remove(added[0].id);
  assert.deepEqual((await store.list()).map((d) => d.name), ['New', 'D3', 'D4', 'D5']);
  await assert.rejects(store.remove(added[0].id), { status: 404 });
  await store.remove(added[2].id); // still works after an error
  assert.deepEqual(await fs.readdir(path.join(dir, 'data')), ['devices.json']);
  await fs.rm(dir, { recursive: true });
});
