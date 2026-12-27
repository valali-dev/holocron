// Asks the server to switch off. Holocron cannot do that itself: it only
// leaves a request file, which a small service on the server picks up (see
// server/). The PIN protects just this, the rest of the page stays open.
import fs from 'node:fs/promises';
import { createHash, timingSafeEqual } from 'node:crypto';
import { InputError } from './store.js';

const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60000;
const hash = (text) => createHash('sha256').update(text).digest();

export function createPower({ pin, file, waitMs = 8000 }) {
  const ready = /^\d{6,}$/.test(pin || '');
  if (pin && !ready) console.error('POWEROFF_PIN needs at least 6 digits, so switching off stays disabled.');
  let failures = 0;
  let lockedUntil = 0;
  let busy = false;

  // Counts for all devices together, otherwise the lock could be avoided.
  function checkPin(input) {
    const minutes = Math.ceil((lockedUntil - Date.now()) / 60000);
    if (minutes > 0) throw new InputError(`Too many wrong PINs. Try again in ${minutes} min.`, 429);
    if (typeof input === 'string' && timingSafeEqual(hash(input), hash(pin))) {
      failures = 0;
      return;
    }
    failures++;
    if (failures >= MAX_FAILURES) {
      failures = 0;
      lockedUntil = Date.now() + LOCK_MS;
      console.error('Switching off is locked for 15 minutes after too many wrong PINs.');
      throw new InputError('Too many wrong PINs. Try again in 15 min.', 429);
    }
    throw new InputError('Wrong PIN.', 403);
  }

  return {
    ready,
    async request(input) {
      if (!ready) throw new InputError('Switching off is not set up yet. The README explains how.');
      checkPin(input);
      if (busy) throw new InputError('The server is already being switched off.', 409);
      busy = true;
      try {
        await fs.writeFile(file, '');
        // The service deletes the file as soon as it has seen it.
        for (const end = Date.now() + waitMs; Date.now() < end;) {
          await new Promise((resolve) => setTimeout(resolve, 200));
          if (!await fs.stat(file).catch(() => null)) return {};
        }
        await fs.rm(file, { force: true });
      } catch (err) {
        console.error('Cannot ask the server to switch off:', err.message);
        throw new InputError('Holocron cannot write to its data folder on the server.', 500);
      } finally {
        busy = false;
      }
      throw new InputError('The server did not react. Is holocron-poweroff.path running there?', 503);
    },
  };
}
