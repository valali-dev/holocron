// Keeps one value per minute for 30 days in a small SQLite database.
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const MINUTE = 60;
const DAY = 86400;
const KEEP_DAYS = 30;
const FLUSH_SAMPLES = 5; // write every 5 minutes, that is easier on the disks
const METRICS = ['cpu', 'memory', 'temperature'];

// Range in seconds and the length of one point in the chart.
export const RANGES = {
  '1h': { length: 3600, step: MINUTE },
  '24h': { length: DAY, step: 5 * MINUTE },
  '7d': { length: 7 * DAY, step: 30 * MINUTE },
  '30d': { length: 30 * DAY, step: 120 * MINUTE },
};

function open(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    CREATE TABLE IF NOT EXISTS samples (
      scope TEXT NOT NULL,   -- '' is the server, otherwise the container name
      metric TEXT NOT NULL,
      time INTEGER NOT NULL, -- seconds, always a full minute
      value REAL NOT NULL,
      PRIMARY KEY (scope, metric, time)
    ) WITHOUT ROWID;
  `);
  return db;
}

export function createHistory(file) {
  let db;
  try {
    db = open(file);
  } catch (err) {
    // A damaged file is put aside, so the history starts again.
    if (!fs.existsSync(file)) throw err;
    console.error('The history is damaged and starts again:', err.message);
    for (const end of ['', '-wal', '-shm']) {
      if (fs.existsSync(file + end)) fs.renameSync(file + end, `${file}.broken${end}`);
    }
    db = open(file);
  }

  const insert = db.prepare('INSERT OR REPLACE INTO samples (scope, metric, time, value) VALUES (?, ?, ?, ?)');
  const prune = db.prepare('DELETE FROM samples WHERE time < ?');
  let waiting = [];

  function flush() {
    if (!waiting.length) return;
    db.exec('BEGIN');
    try {
      for (const { time, rows } of waiting) {
        for (const [scope, metric, value] of rows) insert.run(scope, metric, time, value);
      }
      prune.run(waiting.at(-1).time - KEEP_DAYS * DAY);
      db.exec('COMMIT');
      waiting = [];
    } catch (err) {
      db.exec('ROLLBACK');
      if (waiting.length > 60) waiting.shift(); // do not grow forever on a full disk
      throw err;
    }
  }

  return {
    // rows: [scope, metric, value]
    add(seconds, rows) {
      const valid = rows.filter(([, , value]) => Number.isFinite(value));
      waiting.push({ time: Math.round(seconds / MINUTE) * MINUTE, rows: valid });
      if (waiting.length >= FLUSH_SAMPLES) flush();
    },

    // Points are [time, average, peak]. Times without values are left out.
    read(scope, range, now) {
      flush();
      const { length, step } = RANGES[range];
      const from = Math.floor((now - length) / step) * step;
      const metrics = {};
      for (const metric of METRICS) {
        const rows = db.prepare(`
          SELECT time / ${step} * ${step} AS start, AVG(value) AS average, MAX(value) AS peak FROM samples
          WHERE scope = ? AND metric = ? AND time >= ? AND time <= ? GROUP BY start ORDER BY start
        `).all(scope, metric, from, Math.ceil(now));
        if (rows.length) metrics[metric] = rows.map((r) => [r.start, r.average, r.peak]);
      }
      return { from, to: Math.ceil(now), step, metrics };
    },

    close() {
      flush();
      db.close();
    },
  };
}

// Measures at every full minute.
export function startRecording(history, readHost, readContainers) {
  let timer = null;

  async function record() {
    const [host, containers] = await Promise.all([readHost(), readContainers().catch(() => [])]);
    const rows = [
      ['', 'cpu', host.cpu?.percent],
      ['', 'memory', host.memory && (host.memory.used / host.memory.total) * 100],
      ['', 'temperature', host.temperature ?? undefined],
    ];
    for (const c of containers) {
      rows.push([c.id, 'cpu', c.cpu ?? undefined], [c.id, 'memory', c.memory ?? undefined]);
    }
    history.add(Date.now() / 1000, rows);
  }

  function plan() {
    timer = setTimeout(() => {
      record().catch((err) => console.error('Cannot record the history:', err.message)).finally(plan);
    }, 60000 - (Date.now() % 60000));
  }

  record().catch((err) => console.error('Cannot record the history:', err.message)).finally(plan);
  return () => clearTimeout(timer);
}
