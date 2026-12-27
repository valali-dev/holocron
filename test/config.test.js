import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { parseConfig, applyConfig, readConfig } from '../src/config.js';
import { publicPorts } from '../src/containers.js';

const container = (id, ports = []) => ({ id, ports, state: 'running' });

test('config changes names, order and hides services; new ones still appear', () => {
  const list = applyConfig(
    [container('zeta'), container('alpha', [81, 90]), container('wiki', [3100]), container('secret')],
    { wiki: { name: 'Grimoire', icon: '📖' }, secret: { hide: true }, alpha: { port: 90, link: false } },
  );
  assert.deepEqual(list.map((s) => s.name), ['Grimoire', 'alpha', 'zeta']);
  assert.deepEqual(list.map((s) => s.port), [3100, 90, null]);
  assert.deepEqual(list.map((s) => s.link), [true, false, true]);
});

test('mistakes in the file are reported', () => {
  assert.throws(() => parseConfig('{ "services": {}, }'));
  assert.throws(() => parseConfig('{"services": []}'), /services/);
  assert.throws(() => parseConfig('{"sshUser": "x; reboot"}'), /sshUser/);
  assert.throws(() => parseConfig('{"backups": {"wiki": {"maxAgeDays": "x"}}}'), /maxAgeDays/);
  assert.throws(() => parseConfig('{"services": {"x": {"url": "javascript:alert(1)"}}}'), /x: "url"/);
});

test('missing file is fine, the shipped file is valid', async () => {
  assert.deepEqual(await readConfig('/does/not/exist'), { services: {}, backups: {}, alerts: {}, sshUser: null, error: null });
  parseConfig(await fs.readFile(new URL('../config/services.json', import.meta.url), 'utf8'));
});

test('only ports that other devices can open count', () => {
  assert.deepEqual(publicPorts([
    { IP: '192.168.1.100', PrivatePort: 3000, PublicPort: 3100, Type: 'tcp' },
    { IP: '100.100.53.111', PrivatePort: 3000, PublicPort: 3100, Type: 'tcp' },
    { IP: '127.0.0.1', PrivatePort: 1, PublicPort: 99, Type: 'tcp' },
    { IP: '0.0.0.0', PrivatePort: 53, PublicPort: 53, Type: 'udp' },
    { PrivatePort: 11434, Type: 'tcp' },
  ]), [3100]);
});
