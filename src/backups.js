// Reads what the collector found and decides whether the backups are fine.
import fs from 'node:fs/promises';

const DEFAULT_DAYS = 8;
const MAX_REPORT_AGE = 30 * 60; // the collector reports every 10 minutes

export async function readCollected(file, now) {
  try {
    const report = JSON.parse(await fs.readFile(file, 'utf8'));
    return now - report.at > MAX_REPORT_AGE ? null : report;
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Cannot read the collected values:', err.message);
    return null;
  }
}

// null means that nothing is known, for example because the collector is off.
export function judgeBackups(report, settings, now) {
  if (!report) return null;
  return report.backups.map((backup) => {
    const own = { ...settings[backup.kind], ...settings[backup.id] };
    const days = own.maxAgeDays ?? DEFAULT_DAYS;
    let state = 'ok';
    if (backup.unreadable) state = 'unreadable';
    else if (!backup.count) state = 'none';
    else if (backup.empty) state = 'empty';
    else if (now - backup.last > days * 86400) state = 'old';
    const name = own.name || backup.kind;
    return {
      id: backup.id,
      kind: backup.kind,
      log: backup.log ?? null,
      group: name, // without the name of the repository, which is often a user
      name: backup.repo && !settings[backup.id]?.name ? `${name} (${backup.repo})` : name,
      icon: own.icon,
      state,
      days,
      count: backup.count ?? null,
      last: backup.last ?? null,
      size: backup.size ?? null,
    };
  });
}
