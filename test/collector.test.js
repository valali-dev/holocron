import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { collect } from '../src/collector.js';
import { judgeBackups, readCollected } from '../src/backups.js';

const DAY = 86400;

test('counts pages and finds backups', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-'));
  t.after(() => fs.rm(dir, { recursive: true }));
  const now = Math.round(Date.now() / 1000);
  const write = async (file, daysAgo = 0, size = 1000) => {
    const full = path.join(dir, file);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, 'x'.repeat(size));
    await fs.utimes(full, now - daysAgo * DAY, now - daysAgo * DAY);
  };
  await write('wiki/Shelf/Book/Page.md', 2);
  await write('wiki/Start.md', 5);
  await write('wiki/.trash/Old.md');
  await write('wiki/themes/x.md');
  await write('wiki/pins.json');
  await write('wiki/assets/a.png');
  await write('backups/own-wiki/own-wiki-2026-12-11.tar.gz', 11);
  await write('backups/own-wiki/own-wiki-2026-12-18.tar.gz', 4, 5000);
  await write('backups/backup.log');
  await write('restic/vampy/config', 20);
  await write('restic/vampy/snapshots/aa', 10);
  await write('restic/vampy/snapshots/bb', 9);
  await write('restic/anna/pc/config', 1);
  await fs.mkdir(path.join(dir, 'restic/anna/pc/snapshots'));

  const sources = { wiki: `${dir}/wiki`, wikiBackups: `${dir}/backups`, restic: `${dir}/restic` };
  const report = await collect(sources);
  assert.deepEqual(report.wiki, { pages: 2, assets: 1, lastEdit: now - 2 * DAY });

  const settings = { wiki: { name: 'Grimoire', maxAgeDays: 8 }, restic: { maxAgeDays: 7 }, 'restic/vampy': { name: 'Laptop' } };
  const result = judgeBackups(report, settings, now);
  const short = Object.fromEntries(result.map((b) => [b.name, [b.state, b.count, b.last && (now - b.last) / DAY]]));
  assert.deepEqual(short, { Grimoire: ['ok', 2, 4], Laptop: ['old', 2, 9], 'restic (anna/pc)': ['none', 0, null] });
  assert.equal(result[0].size, 5000);
  assert.equal(judgeBackups(report, settings, now + 10 * DAY)[0].state, 'old');

  await write('backups/own-wiki/own-wiki-2026-12-22.tar.gz', 0, 45);
  assert.equal(judgeBackups(await collect(sources), settings, now)[0].state, 'empty');

  t.mock.method(console, 'error', () => {});
  const broken = await collect({ wiki: '/none', wikiBackups: '/none', restic: '/none' });
  assert.equal(broken.wiki, null);
  assert.deepEqual(judgeBackups(broken, {}, now).map((b) => b.state), ['unreadable', 'unreadable']);
});

test('an old report counts as unknown', async (t) => {
  const file = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-')), 'status.json');
  t.after(() => fs.rm(path.dirname(file), { recursive: true }));
  assert.equal(await readCollected(file, 5000), null);
  await fs.writeFile(file, '{"at": 1000, "backups": []}');
  assert.ok(await readCollected(file, 2000));
  assert.equal(await readCollected(file, 5000), null);
  assert.equal(judgeBackups(null, {}, 0), null);
});
