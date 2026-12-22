// Decides once a minute whether something has to be reported. The messages
// stay free of addresses, host names and user names on purpose.
import fs from 'node:fs/promises';

const DAY = 86400;
const REMIND_AFTER = DAY;
const PAUSE = 5 * 60; // no check for this long means the server was off

const SERVICE_PROBLEMS = {
  crashed: 'has crashed',
  restarting: 'keeps restarting',
  unhealthy: 'reports a problem',
};

// Each kind is a list of problems, or null when nothing is known right now.
export function findProblems({ host, services, backups }, seen, settings = {}) {
  const raid = host?.raid;
  const found = { raid: null, services: null, backups: null };

  if (raid) {
    found.raid = raid.length ? [] : [{ key: 'raid', state: 'missing', name: 'RAID', text: 'RAID: no array found' }];
    for (const a of raid) {
      if (!['degraded', 'inactive', 'rebuilding'].includes(a.state)) continue;
      const disks = a.expected == null ? '' : `: ${a.working} of ${a.expected} disks working`;
      const failed = a.failed.length ? `. Failed: ${a.failed.join(', ')}` : '';
      found.raid.push({
        key: `raid/${a.name}`, state: a.state, name: `RAID ${a.name}`, text: `RAID ${a.name} is ${a.state}${disks}${failed}`,
      });
    }
  }
  if (services) {
    // Old leftovers of tests that never ran under Holocron are not reported.
    found.services = services
      .filter((s) => SERVICE_PROBLEMS[s.state] && s.alerts !== false && seen.includes(s.id))
      .map((s) => ({ key: `service/${s.id}`, state: 'down', name: s.name, text: `${s.name} ${SERVICE_PROBLEMS[s.state]}` }));
  }
  if (backups) {
    const texts = {
      old: (b) => `is older than ${b.days} days`, none: () => 'was not found', empty: () => 'is empty', unreadable: () => 'cannot be read',
    };
    found.backups = backups
      .filter((b) => texts[b.state])
      .map((b) => ({ key: `backup/${b.id}`, state: b.state, name: `Backup ${b.group}`, text: `Backup ${b.group} ${texts[b.state](b)}` }));
  }
  for (const kind of Object.keys(found)) if (settings[kind] === false) found[kind] = [];
  return found;
}

// Changes the memory and returns the lines to send. A service may stumble for
// a moment, so it is reported after "serviceMinutes" and only counts as fine
// again after the same time. This also catches one that restarts forever.
export function updateMemory(memory, found, now, serviceMinutes = 5) {
  const lines = [];
  const wait = (kind) => (kind === 'services' ? serviceMinutes * 60 : 0);
  const wasOff = now - (memory.checked ?? now) > PAUSE;
  memory.checked = now;

  for (const [kind, problems] of Object.entries(found)) {
    if (!problems) continue;
    for (const problem of problems) {
      const entry = memory.open[problem.key] ??= { kind, since: now };
      if (wasOff && !entry.sent) entry.since = now;
      const changed = entry.sent && entry.state !== problem.state;
      Object.assign(entry, { name: problem.name, state: problem.state, lastBad: now });
      if (!entry.sent ? now - entry.since >= wait(kind) : changed) {
        lines.push(`🔴 ${problem.text}`);
        entry.sent = now;
      } else if (entry.sent && now - entry.sent >= REMIND_AFTER) {
        lines.push(`🔴 Still a problem: ${problem.text}`);
        entry.sent = now;
      }
    }
    // Without any array nothing can be said about the single ones.
    if (kind === 'raid' && problems.some((p) => p.state === 'missing')) continue;
    for (const [key, entry] of Object.entries(memory.open)) {
      if (entry.kind !== kind || problems.some((p) => p.key === key)) continue;
      if (now - entry.lastBad < wait(kind)) continue;
      if (entry.sent) lines.push(`🟢 ${entry.name} is fine again`);
      delete memory.open[key];
    }
  }
  return lines;
}

export function createAlerts(file, send) {
  let memory = null;
  let error = null;
  let lastTest = 0;

  async function load() {
    try {
      memory = { open: {}, seen: [], ...JSON.parse(await fs.readFile(file, 'utf8')) };
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('The memory of the messages starts again:', err.message);
      memory = { open: {}, seen: [] };
    }
  }

  async function check(status, settings = {}) {
    if (!send) return;
    if (!memory) await load();
    const next = structuredClone(memory);
    if (status.services) {
      const running = status.services.filter((s) => s.state === 'running').map((s) => s.id);
      const existing = status.services.map((s) => s.id);
      next.seen = [...new Set([...next.seen, ...running])].filter((id) => existing.includes(id));
    }
    const found = findProblems(status, next.seen, settings);
    const lines = updateMemory(next, found, Math.round(Date.now() / 1000), settings.serviceMinutes);
    if (lines.length) {
      try {
        await send(['Holocron', ...lines].join('\n'));
        error = null;
      } catch (err) {
        // Not remembered as sent, so the next minute tries again.
        if (error !== err.message) console.error(err.message);
        error = err.message;
        memory.checked = next.checked;
        return;
      }
    }
    memory = next;
    await fs.writeFile(`${file}.tmp`, JSON.stringify(memory));
    await fs.rename(`${file}.tmp`, file);
  }

  return {
    check,
    state: () => ({ ready: Boolean(send), error }),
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
