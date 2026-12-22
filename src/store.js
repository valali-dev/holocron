// A list in a JSON file that is changed on the page (devices, themes).
import fs from 'node:fs/promises';
import path from 'node:path';

// Mistakes of the person using the page, with a text they can act on.
export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function text(value, label, max) {
  if (value == null) return '';
  if (typeof value !== 'string') throw new InputError(`${label} must be text.`);
  const clean = value.trim();
  if (clean.length > max) throw new InputError(`${label} is too long (at most ${max} characters).`);
  return clean;
}

export function createListStore(file) {
  let queue = Promise.resolve();

  async function list() {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
  }

  // One change after the other, and never a half-written file.
  function change(edit) {
    const run = queue.then(async () => {
      const entries = await list();
      const result = edit(entries);
      const temp = `${file}.tmp`;
      try {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(temp, `${JSON.stringify(entries, null, 2)}\n`);
        await fs.rename(temp, file);
      } catch (err) {
        console.error(`Cannot save ${file}:`, err.message);
        throw new InputError('Holocron cannot write to its data folder on the server.', 500);
      }
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }

  return { list, change };
}
