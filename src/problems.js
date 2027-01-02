// Finds everything that is wrong right now and explains it. "text" is what
// Telegram gets, so it contains no addresses, paths or user names. "details",
// "hint" and "command" are only shown on the page.
const SERVICE_PROBLEMS = {
  crashed: 'has crashed',
  restarting: 'keeps restarting',
  unhealthy: 'reports a problem',
};

const EXIT_CODES = {
  1: 'the program stopped with an error',
  126: 'the start command is not allowed to run',
  127: 'the start command was not found',
  134: 'the program aborted itself',
  137: 'it was killed from outside',
  139: 'the program accessed memory it must not use',
};

function raidProblems(raid) {
  if (!raid) return null;
  if (!raid.length) {
    return [{
      key: 'raid',
      state: 'missing',
      name: 'RAID',
      text: 'RAID: no array found',
      details: ['Linux does not report any RAID array at the moment.'],
      hint: 'Do not write anything to the disks. Check first whether the server sees both of them.',
      command: 'cat /proc/mdstat; lsblk -o NAME,SIZE,MODEL,SERIAL',
    }];
  }
  const hints = {
    degraded: 'The other disk still has all data, and everything keeps running. Do not pull out a disk on suspicion: compare the serial number first.',
    inactive: 'The array is not running. Do not write anything to the disks before the cause is clear.',
    rebuilding: 'The data is being copied to the new disk. This takes hours, and the server should stay on until it is done.',
  };
  return raid.filter((a) => hints[a.state]).map((a) => {
    const disks = a.expected == null ? '' : `: ${a.working} of ${a.expected} disks working`;
    const failed = a.failed.length ? `. Failed: ${a.failed.join(', ')}` : '';
    return {
      key: `raid/${a.name}`,
      state: a.state,
      name: `RAID ${a.name}`,
      text: `RAID ${a.name} is ${a.state}${disks}${failed}`,
      details: [
        a.failed.length ? `Linux marked this disk as failed: ${a.failed.join(', ')}` : null,
        !a.failed.length && a.state === 'degraded' ? 'One disk is missing completely. It may be dead, or a cable may be loose.' : null,
      ].filter(Boolean),
      hint: hints[a.state],
      command: `sudo mdadm --detail /dev/${a.name}; lsblk -o NAME,SIZE,MODEL,SERIAL`,
    };
  });
}

function serviceDetails({ reason }) {
  if (!reason) return [];
  const { exitCode, oomKilled, error, finishedAt, restarts, healthOutput } = reason;
  return [
    oomKilled ? 'It needed more memory than was available, so Linux stopped it.' : null,
    !oomKilled && exitCode ? `Exit code ${exitCode}${EXIT_CODES[exitCode] ? `: ${EXIT_CODES[exitCode]}` : ''}` : null,
    error ? `Docker says: ${error}` : null,
    restarts ? `Restarts so far: ${restarts}` : null,
    finishedAt ? `Last stopped: ${finishedAt}` : null,
    healthOutput ? `Health check: ${healthOutput}` : null,
  ].filter(Boolean);
}

// Old leftovers of tests that never ran under Holocron are not reported.
function serviceProblems(services, seen) {
  if (!services) return null;
  return services.filter((s) => SERVICE_PROBLEMS[s.state] && seen.includes(s.id)).map((s) => ({
    key: `service/${s.id}`,
    state: 'down',
    name: s.name,
    text: `${s.name} ${SERVICE_PROBLEMS[s.state]}${s.reason?.oomKilled ? ': out of memory' : ''}`,
    details: serviceDetails(s),
    hint: 'The log of the service shows what happened right before.',
    command: `docker logs --tail 50 ${s.id}`,
  }));
}

function backupProblems(backups) {
  if (!backups) return null;
  const texts = {
    old: (b) => `is older than ${b.days} days`,
    none: () => 'was not found',
    empty: () => 'is empty',
    unreadable: () => 'cannot be read',
  };
  const hints = {
    wiki: {
      old: 'The weekly cron job did not run, for example because the server was off, or it failed.',
      none: 'The cron job has not written a backup yet, or it writes to another folder.',
      empty: 'The script ran, but found nothing to save. Check the folder it reads from.',
    },
    restic: {
      old: 'No new backup has arrived. If there is no report from Backrest, the PC was off, Backrest was not running, or it could not reach the server.',
      none: 'There is a repository without any backup. Run the plan in Backrest once.',
    },
  };
  const commands = { wiki: 'crontab -l; ls -l /mnt/data/vampire/backups', restic: 'docker logs --tail 50 rest-server' };
  return backups.filter((b) => texts[b.state]).map((b) => ({
    key: `backup/${b.id}`,
    mute: `backup/${b.kind}`,
    state: b.state,
    name: `Backup ${b.group}`,
    text: `Backup ${b.group} ${texts[b.state](b)}`,
    details: [
      b.last ? `Last backup: ${new Date(b.last * 1000).toISOString()}` : null,
      b.count != null ? `Backups found: ${b.count}` : null,
      b.log ? `End of the log:\n${b.log}` : null,
    ].filter(Boolean),
    hint: b.state === 'unreadable'
      ? 'The collector is not allowed to read the folder, or the folder is gone.'
      : hints[b.kind]?.[b.state],
    command: b.state === 'unreadable' ? 'docker logs --tail 50 holocron-collector' : commands[b.kind],
  }));
}

function backrestProblems(reports) {
  if (!reports) return null;
  return reports.map((r) => ({
    key: `backrest/${r.source}/${r.task}`,
    mute: 'backup/restic',
    state: `${r.at}`,
    name: `Backup restic${r.source ? ` (${r.source})` : ''}`,
    text: `Backup restic${r.source ? ` (${r.source})` : ''} failed${r.cause ? `: ${r.cause.short}` : ''}`,
    details: [`Backrest: ${r.task}`, r.error || 'Backrest sent no error text.'],
    hint: r.cause?.hint || 'The log of this run in Backrest shows more.',
    command: null,
  }));
}

// Each kind is a list of problems, or null when nothing is known right now.
export function findProblems({ host, services, backups, reports }, seen) {
  return {
    raid: raidProblems(host?.raid),
    services: serviceProblems(services, seen),
    backups: backupProblems(backups),
    backrest: backrestProblems(reports),
  };
}
