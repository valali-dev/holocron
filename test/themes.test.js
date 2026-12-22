import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { cleanTheme, createThemeStore } from '../src/themes.js';

const theme = (more) => ({ name: 'Red Alert', base: 'dark', ...more });

test('only safe values are accepted', () => {
  assert.equal(cleanTheme(theme()).id, 'red-alert');
  for (const [bad, message] of [
    [null, /not a theme/], [[], /not a theme/], [{ base: 'dark' }, /name/], [theme({ name: 'Dark' }), /built in/],
    [theme({ base: 'x' }), /base/], [theme({ background: 'url(x)' }), /background/],
    [theme({ colors: { bg: 'red' } }), /#1a2b3c/], [theme({ colors: { bg: '#fff;x' } }), /#1a2b3c/],
    [theme({ colors: { nope: '#fff' } }), /Unknown/], [theme({ texts: { a: 1 } }), /must be text/],
  ]) assert.throws(() => cleanTheme(bad), message);
  assert.equal(cleanTheme(theme({ evil: 1 })).evil, undefined);
});

test('the themes in the repo are valid', async () => {
  const dir = new URL('../themes/', import.meta.url);
  for (const file of await fs.readdir(dir)) cleanTheme(JSON.parse(await fs.readFile(new URL(file, dir), 'utf8')));
});

test('the same name replaces a theme', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-'));
  t.after(() => fs.rm(dir, { recursive: true }));
  const store = createThemeStore(path.join(dir, 'themes.json'));
  await store.add(theme({ version: '1' }));
  await store.add(theme({ version: '2' }));
  assert.deepEqual((await store.list()).map((x) => x.version), ['2']);
  await store.remove('red-alert');
  await assert.rejects(store.remove('red-alert'), { status: 404 });
});
