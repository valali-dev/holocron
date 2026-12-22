// The devices under "Other devices". They are added on the page and stored
// in data/devices.json.
import { randomUUID } from 'node:crypto';
import { InputError, text, createListStore } from './store.js';

const MAX_DEVICES = 100;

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
  const { list, change } = createListStore(file);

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
