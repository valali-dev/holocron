// Which messages are sent, chosen on the page and kept in data/settings.json.
// Until something is chosen, "alerts" in config/services.json applies.
import fs from 'node:fs/promises';
import { InputError } from './store.js';

const SWITCHES = ['raid', 'services', 'backups', 'reminders', 'recovery'];

export function cleanSettings(input) {
  const result = {};
  for (const name of SWITCHES) {
    if (typeof input?.[name] !== 'boolean') throw new InputError(`"${name}" must be on or off.`);
    result[name] = input[name];
  }
  const { serviceMinutes, muted } = input;
  if (!Number.isInteger(serviceMinutes) || serviceMinutes < 1 || serviceMinutes > 1440) {
    throw new InputError('The waiting time must be between 1 and 1440 minutes.');
  }
  if (!Array.isArray(muted) || muted.length > 200 || !muted.every((m) => /^(service|backup)\/[\w.-]{1,100}$/.test(m))) {
    throw new InputError('The list of switched off messages is not valid.');
  }
  return { ...result, serviceMinutes, muted: [...new Set(muted)] };
}

export function createSettings(file) {
  return {
    async read({ alerts = {}, services = {} } = {}) {
      try {
        return cleanSettings(JSON.parse(await fs.readFile(file, 'utf8')));
      } catch (err) {
        if (err.code !== 'ENOENT') console.error('The chosen messages cannot be read:', err.message);
      }
      return {
        ...Object.fromEntries(SWITCHES.map((name) => [name, alerts[name] !== false])),
        serviceMinutes: alerts.serviceMinutes || 5,
        muted: Object.keys(services).filter((id) => services[id].alerts === false).map((id) => `service/${id}`),
      };
    },
    async write(input) {
      const settings = cleanSettings(input);
      try {
        await fs.writeFile(`${file}.tmp`, `${JSON.stringify(settings, null, 2)}\n`);
        await fs.rename(`${file}.tmp`, file);
      } catch (err) {
        console.error('Cannot save the chosen messages:', err.message);
        throw new InputError('Holocron cannot write to its data folder on the server.', 500);
      }
      return settings;
    },
  };
}
