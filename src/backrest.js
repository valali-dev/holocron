// Receives the notifications of Backrest. Backrest can send to a Gotify
// server, so Holocron answers at the same address in the same format. The
// text is the one Backrest builds in: lines with "Task:", "Event:", "Error:".
import { createHash, timingSafeEqual } from 'node:crypto';
import { InputError, createListStore } from './store.js';

const MAX_SOURCES = 50;
const MAX_ERROR = 1500;
const DEFAULT_TITLE = 'Backrest Event';
const hash = (text) => createHash('sha256').update(text).digest();

// "short" also goes to Telegram, so it must stay general.
const CAUSES = [
  [/already locked|unable to create lock/i, 'the repository is locked',
    'Another backup is still running, or an earlier one was interrupted. If none is running, unlock the repository in Backrest and start the plan again.'],
  [/wrong password|no key found/i, 'wrong repository password',
    'The password of the repository in Backrest does not match the one it was created with.'],
  [/\b401\b|unauthorized/i, 'the login was refused',
    'User name or password for the backup server is wrong. Check the environment variables of the repository in Backrest and .htpasswd on the server.'],
  [/\b403\b|forbidden/i, 'the server refused the access',
    'The backup server is append-only, so Backrest must not delete anything. Switch off "forget" and "prune" for this repository. Otherwise the user opens a folder that is not their own.'],
  [/no space left|insufficient storage|\b507\b|not enough space/i, 'no space left',
    'A disk is full. The storage section shows whether it is on the server, otherwise it is the PC.'],
  [/no such host|connection refused|connection reset|dial tcp|timeout|timed out|deadline exceeded|unreachable|\bEOF\b/i, 'no connection to the backup server',
    'The PC could not reach the backup server, or the connection broke. Check whether Tailscale was connected and the server was on.'],
  [/ciphertext verification|hash mismatch|invalid data returned|pack .*(damaged|corrupt)|repository contains errors/i, 'the repository may be damaged',
    'Do not delete anything. Run a check of the repository in Backrest first and keep its output.'],
  [/cannot find the (path|file)|no such file or directory|does not exist|all (source|target) (directories|files)/i, 'a folder to save was not found',
    'A folder in the plan does not exist any more, or its drive was not connected.'],
  [/access is denied|permission denied|being used by another process|could not be read/i, 'some files could not be read',
    'Files were open in another program, or Backrest is not allowed to read them.'],
];

export function findCause(error) {
  const match = CAUSES.find(([pattern]) => pattern.test(error || ''));
  return match ? { short: match[1], hint: match[2] } : null;
}

export function parseNotification({ title, message }) {
  if (typeof message !== 'string') throw new InputError('"message" is missing.');
  const line = (name) => message.match(new RegExp(`^${name}: *(.+?)\\s*$`, 'm'))?.[1];
  const event = line('Event');
  const task = line('Task')?.replace(/ at \d{4}-\d\d-\d\dT\S+$/, '').replace(/^"(.*)"$/, '$1');
  if (!event || !task) throw new InputError('This is not a notification of Backrest with its standard text.');
  const error = message.match(/^Error: *([\s\S]+)$/m)?.[1]
    // Addresses can contain the login: rest:http://user:password@server
    .replace(/\/\/[^/\s@]+@/g, '//***@').trim().slice(0, MAX_ERROR) || null;
  let result = 'info';
  if (/error$/.test(event)) result = 'failed';
  else if (/warning$/.test(event)) result = 'warning';
  else if (/success$/.test(event)) result = 'ok';
  const source = typeof title === 'string' && title.trim() !== DEFAULT_TITLE ? title.trim().slice(0, 40) : '';
  return { source, task: task.slice(0, 200), event: event.slice(0, 40), result, error };
}

export function createBackrest(file, token) {
  const ready = (token || '').length >= 16;
  if (token && !ready) console.error('REPORT_TOKEN needs at least 16 characters, so reports of Backrest are refused.');
  const store = createListStore(file);

  return {
    ready,
    async receive(given, body) {
      if (!ready) throw new InputError('Reports are not set up yet. The README explains how.', 403);
      if (!timingSafeEqual(hash(given || ''), hash(token))) throw new InputError('Wrong token.', 401);
      const report = { ...parseNotification(body || {}), at: Math.round(Date.now() / 1000) };
      if (report.result === 'info') return; // started or skipped
      // Only the newest result of every task counts.
      await store.change((reports) => {
        const index = reports.findIndex((r) => r.source === report.source && r.task === report.task);
        if (index >= 0) reports.splice(index, 1);
        reports.unshift(report);
        reports.splice(MAX_SOURCES);
      });
    },
    list: () => store.list().then((reports) => reports.map((r) => ({ ...r, cause: findCause(r.error) }))),
    clear: () => store.change((reports) => { reports.length = 0; }),
  };
}

// A newer backup in the repository shows that the problem is over, even when
// Backrest does not report successes.
export const failedReports = (reports, lastBackup) => reports
  .filter((r) => r.result === 'failed' && !(/^backup/i.test(r.task) && lastBackup > r.at));
