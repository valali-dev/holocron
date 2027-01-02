// Runs once a minute: keeps a log of all problems for the page and decides
// which of them are sent to Telegram.
import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { findProblems } from './problems.js';

const DAY = 86400;
const REMIND_AFTER = DAY;
const PAUSE = 5 * 60; // no check for this long means the server was off
const MAX_LOG = 100;
const MAX_WAITING = 30;

// Every problem belongs to one of the three switches on the page.
const SWITCH = { raid: 'raid', services: 'services', backups: 'backups', backrest: 'backups' };

const isWanted = (kind, problem, settings) => settings[SWITCH[kind]] !== false
  && !settings.muted?.includes(problem.mute || problem.key);

// Changes the memory. A service may stumble for a moment, so it is reported
// after "serviceMinutes" and only counts as fine again after the same time.
// This also catches one that restarts forever.
export function updateMemory(memory, found, now, settings = {}) {
  const wait = (kind) => (kind === 'services' ? (settings.serviceMinutes ?? 5) * 60 : 0);
  const wasOff = now - (memory.checked ?? now) > PAUSE;
  memory.checked = now;
  const { log, outbox } = memory;

  for (const [kind, problems] of Object.entries(found)) {
    if (!problems) continue;
    for (const problem of problems) {
      const entry = memory.open[problem.key] ??= { kind, since: now };
      if (wasOff && !entry.logId) entry.since = now;
      const changed = entry.state !== problem.state;
      Object.assign(entry, { name: problem.name, state: problem.state, lastBad: now });

      const { text, details, hint, command } = problem;
      if (!entry.logId && (entry.sent || now - entry.since >= wait(kind))) {
        entry.logId = randomUUID();
        log.unshift({ id: entry.logId, start: entry.since, end: null });
        log.splice(MAX_LOG);
      }
      if (!entry.logId) continue;
      // The explanation can become better while the problem lasts.
      const report = log.find((r) => r.id === entry.logId);
      if (report) Object.assign(report, { text, details, hint, command });

      if (!isWanted(kind, problem, settings)) continue;
      if (!entry.sent || changed) {
        outbox.push(`🔴 ${text}`);
        entry.sent = now;
      } else if (now - entry.sent >= REMIND_AFTER && settings.reminders !== false) {
        outbox.push(`🔴 Still a problem: ${text}`);
        entry.sent = now;
      }
    }
    // Without any array nothing can be said about the single ones.
    if (kind === 'raid' && problems.some((p) => p.state === 'missing')) continue;
    for (const [key, entry] of Object.entries(memory.open)) {
      if (entry.kind !== kind || problems.some((p) => p.key === key)) continue;
      if (now - entry.lastBad < wait(kind)) continue;
      const report = log.find((r) => r.id === entry.logId);
      if (report) report.end = now;
      if (entry.sent && settings.recovery !== false) outbox.push(`🟢 ${entry.name} is fine again`);
      delete memory.open[key];
    }
  }
  outbox.splice(0, outbox.length - MAX_WAITING);
}

export const emptyMemory = () => ({ open: {}, seen: [], log: [], outbox: [] });

export function createAlerts(file, send) {
  let memory = null;
  let error = null;
  let lastTest = 0;

  let loading = null;
  const load = () => (loading ??= fs.readFile(file, 'utf8').then(JSON.parse).catch((err) => {
    if (err.code !== 'ENOENT') console.error('The log of problems starts again:', err.message);
    return {};
  }).then((saved) => { memory = { ...emptyMemory(), ...saved }; }));

  async function save() {
    await fs.writeFile(`${file}.tmp`, JSON.stringify(memory));
    await fs.rename(`${file}.tmp`, file);
  }

  async function check(status, settings = {}) {
    await load();
    if (status.services) {
      const running = status.services.filter((s) => s.state === 'running').map((s) => s.id);
      const existing = status.services.map((s) => s.id);
      memory.seen = [...new Set([...memory.seen, ...running])].filter((id) => existing.includes(id));
    }
    // Without Telegram only the log is kept, and nothing counts as sent.
    const allowed = send ? settings : { ...settings, raid: false, services: false, backups: false };
    updateMemory(memory, findProblems(status, memory.seen), Math.round(Date.now() / 1000), allowed);
    await save();

    if (!send) memory.outbox = [];
    if (!memory.outbox.length) return;
    // What cannot be sent waits for the next minute.
    const lines = [...memory.outbox];
    try {
      await send(['Holocron', ...lines].join('\n'));
    } catch (err) {
      if (error !== err.message) console.error(err.message);
      error = err.message;
      return;
    }
    error = null;
    memory.outbox = memory.outbox.slice(lines.length);
    await save();
  }

  return {
    check,
    state: () => ({ ready: Boolean(send), error }),
    async reports() {
      await load();
      return memory.log.map(({ id, text, start, end }) => ({ id, text, start, end }));
    },
    async report(id) {
      await load();
      return memory.log.find((r) => r.id === id) || null;
    },
    // Forgets what is over. Open problems stay.
    async clearLog() {
      await load();
      memory.log = memory.log.filter((r) => r.end == null);
      await save();
    },
    // false: a test was sent only a moment ago
    async test() {
      if (Date.now() - lastTest < 10000) return false;
      lastTest = Date.now();
      await send('Holocron\n🟢 Test message. This is how problems will be reported.');
      error = null;
      return true;
    },
  };
}
