// The devices under "Other devices". They are added on the page and stored
// in data/devices.json.
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const MAX_DEVICES = 100;

// Mistakes of the person using the page, with a text they can act on.
export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function text(value, label, max) {
  if (value == null) return '';
  if (typeof value !== 'string') throw new InputError(`${label} must be text.`);
  const clean = value.trim();
  if (clean.length > max) throw new InputError(`${label} is too long (at most ${max} characters).`);
  return clean;
}

export function cleanDevice(input) {
  const name = text(input?.name, 'Name', 60);
  let url = text(input?.url, 'Address', 2000);
  if (!name) throw new InputError('Enter a name.');
  if (!url) throw new InputError('Enter an address.');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `http://${url}`;
  if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) {
    throw new InputError('This address does not work. Example: 192.168.1.1 or https://example.com');
  }
  return {
    name,
    url: new URL(url).href,
    icon: text(input.icon, 'Icon', 16),
    description: text(input.description, 'Description', 120),
  };
}

export function createDeviceStore(file) {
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
      const devices = await list();
      const result = edit(devices);
      const temp = `${file}.tmp`;
      try {
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(temp, `${JSON.stringify(devices, null, 2)}\n`);
        await fs.rename(temp, file);
      } catch (err) {
        console.error('Cannot save devices:', err.message);
        throw new InputError('Holocron cannot write to its data folder on the server.', 500);
      }
      return result;
    });
    queue = run.catch(() => {});
    return run;
  }

  const find = (devices, id) => {
    const index = devices.findIndex((d) => d.id === id);
    if (index < 0) throw new InputError('This device no longer exists.', 404);
    return index;
  };

  return {
    list,
    async add(input) {
      const device = { id: randomUUID(), ...cleanDevice(input) };
      return change((devices) => {
        if (devices.length >= MAX_DEVICES) throw new InputError(`At most ${MAX_DEVICES} devices are possible.`);
        devices.push(device);
        return device;
      });
    },
    async update(id, input) {
      const device = { id, ...cleanDevice(input) };
      return change((devices) => {
        devices[find(devices, id)] = device;
        return device;
      });
    },
    remove(id) {
      return change((devices) => devices.splice(find(devices, id), 1)[0]);
    },
  };
}
