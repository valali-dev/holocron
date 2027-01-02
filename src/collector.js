// Runs in its own container without any network. It looks into the folders of
// the wiki and the backups (read-only) and writes nothing but a few numbers
// for the dashboard, so the dashboard itself never gets access to them.
import fs from 'node:fs/promises';
import path from 'node:path';

const EVERY_MS = 10 * 60000;
const SMALLEST_ARCHIVE = 200; // bytes, an archive without content is smaller

const seconds = (ms) => Math.round(ms / 1000);

async function* files(dir, depth, skip = () => false) {
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    if (skip(entry.name, dir)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory() && depth > 0) yield* files(full, depth - 1, skip);
    else if (entry.isFile()) yield full;
  }
}

// Same rules as in Grimoire: hidden files, assets/ and themes/ are not pages.
export async function readWiki(root) {
  const skip = (name, dir) => name.startsWith('.') || (dir === root && (name === 'assets' || name === 'themes'));
  let pages = 0;
  let lastEdit = 0;
  for await (const file of files(root, 20, skip)) {
    if (!file.endsWith('.md')) continue;
    pages++;
    lastEdit = Math.max(lastEdit, (await fs.stat(file)).mtimeMs);
  }
  const assets = await fs.readdir(path.join(root, 'assets')).catch(() => []);
  return {
    pages,
    assets: assets.filter((name) => !name.startsWith('.')).length,
    lastEdit: lastEdit ? seconds(lastEdit) : null,
  };
}

// The last lines the backup script wrote.
async function readLog(file) {
  const text = await fs.readFile(file, 'utf8').catch(() => '');
  return text.trim().split('\n').slice(-5).join('\n').slice(-600) || null;
}

export async function readWikiBackups(root) {
  const backup = {
    id: 'wiki', kind: 'wiki', count: 0, last: null, size: null, empty: false, log: await readLog(path.join(root, 'backup.log')),
  };
  for await (const file of files(root, 3)) {
    if (!/^own-wiki-.*\.tar\.gz$/.test(path.basename(file))) continue;
    const { mtimeMs, size } = await fs.stat(file);
    backup.count++;
    if (seconds(mtimeMs) > (backup.last ?? 0)) {
      Object.assign(backup, { last: seconds(mtimeMs), size, empty: size < SMALLEST_ARCHIVE });
    }
  }
  return [backup];
}

// A restic repository has a file "config" and a folder "snapshots" with one
// file per backup. The content is encrypted, only the dates are of interest.
export async function readResticBackups(root) {
  const backups = [];
  async function search(dir, depth) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const has = (name, type) => entries.some((e) => e.name === name && e[type]());
    if (has('config', 'isFile') && has('snapshots', 'isDirectory')) {
      let count = 0;
      let last = null;
      for await (const file of files(path.join(dir, 'snapshots'), 1)) {
        count++;
        last = Math.max(last ?? 0, seconds((await fs.stat(file)).mtimeMs));
      }
      const repo = path.relative(root, dir);
      backups.push({ id: `restic/${repo}`, kind: 'restic', repo, count, last, size: null, empty: false });
      return;
    }
    if (depth === 0) return;
    for (const entry of entries) if (entry.isDirectory()) await search(path.join(dir, entry.name), depth - 1);
  }
  await search(root, 3);
  return backups.length ? backups : [{ id: 'restic', kind: 'restic', repo: null, count: 0, last: null, size: null, empty: false }];
}

export async function collect(sources) {
  const attempt = async (id, read) => {
    try {
      return await read();
    } catch (err) {
      console.error(`Cannot read ${id}:`, err.message);
      return null;
    }
  };
  const [wiki, wikiBackups, restic] = await Promise.all([
    attempt('wiki', () => readWiki(sources.wiki)),
    attempt('wiki backups', () => readWikiBackups(sources.wikiBackups)),
    attempt('restic backups', () => readResticBackups(sources.restic)),
  ]);
  return {
    at: seconds(Date.now()),
    wiki,
    backups: [
      ...(wikiBackups || [{ id: 'wiki', kind: 'wiki', unreadable: true }]),
      ...(restic || [{ id: 'restic', kind: 'restic', unreadable: true }]),
    ],
  };
}

if (process.argv[1] === import.meta.filename) {
  const target = '/collected/status.json';
  const run = async () => {
    try {
      const result = await collect({ wiki: '/sources/wiki', wikiBackups: '/sources/wiki-backups', restic: '/sources/restic' });
      await fs.writeFile(`${target}.tmp`, JSON.stringify(result));
      await fs.rename(`${target}.tmp`, target);
    } catch (err) {
      console.error('Cannot write the result:', err.message);
    }
    setTimeout(run, EVERY_MS);
  };
  console.log('Collector is running');
  run();
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
}
