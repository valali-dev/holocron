// Reads config/services.json and applies it to the list of containers.
import fs from 'node:fs/promises';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function parseConfig(text) {
  const { services = {} } = JSON.parse(text);
  if (!isObject(services)) throw new Error('"services" must be written in { }');
  for (const [id, entry] of Object.entries(services)) {
    if (!isObject(entry)) throw new Error(`${id}: must be written in { }`);
    if (entry.url != null && !(/^https?:\/\//i.test(entry.url) && URL.canParse(entry.url))) {
      throw new Error(`${id}: "url" must start with http:// or https://`);
    }
  }
  return { services };
}

// The file is read again every time, so changes need no restart. With a
// mistake in it, everything keeps running with the defaults plus a message.
export async function readConfig(file) {
  try {
    return { ...parseConfig(await fs.readFile(file, 'utf8')), error: null };
  } catch (err) {
    return { services: {}, error: err.code === 'ENOENT' ? null : err.message };
  }
}

export function applyConfig(containers, services) {
  const order = Object.keys(services);
  const rank = (c) => (order.includes(c.id) ? order.indexOf(c.id) : order.length);
  return containers
    .filter((c) => !services[c.id]?.hide)
    // The order of the file, then all others by name.
    .sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))
    .map(({ ports, ...container }) => {
      const own = Object.hasOwn(services, container.id) ? services[container.id] : {};
      return {
        ...container,
        name: own.name || container.id,
        icon: own.icon,
        description: own.description,
        port: own.port ?? ports[0] ?? null,
        path: own.path,
        url: own.url,
        link: own.link !== false,
      };
    });
}
