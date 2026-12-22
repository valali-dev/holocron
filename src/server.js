import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHostReader } from './host.js';
import { createContainerReader } from './containers.js';
import { readConfig, applyConfig } from './config.js';
import { createDeviceStore, InputError } from './devices.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(import.meta.dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const CONFIG = path.join(ROOT, 'config/services.json');
const MAX_BODY = 10000;

// Only these files are ever served.
const JS = 'text/javascript; charset=utf-8';
const SVG = 'image/svg+xml';
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/theme.js': ['theme.js', JS],
  '/app.js': ['app.js', JS],
  '/copy.js': ['copy.js', JS],
  '/format.js': ['format.js', JS],
  '/dom.js': ['dom.js', JS],
  '/devices.js': ['devices.js', JS],
  '/texts.js': ['texts.js', JS],
  '/favicon.svg': ['favicon.svg', SVG],
  '/icons.svg': ['icons.svg', SVG],
};
for (const weight of [400, 500, 600]) {
  const file = `fonts/chakra-petch-${weight}.woff2`;
  FILES[`/${file}`] = [file, 'font/woff2', 'public, max-age=31536000, immutable'];
}

const HEADERS = {
  // connect-src: the page itself checks whether the services answer.
  'Content-Security-Policy': "default-src 'self'; connect-src 'self' http: https:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

const readHost = createHostReader({
  hostnameFile: '/host/hostname',
  disks: [
    { id: 'ssd', probe: '/host/hostname' },
    { id: 'hdd', probe: '/host/hdd-probe' },
  ],
});
const readContainers = createContainerReader(process.env.DOCKER_PROXY || 'http://docker-proxy:2375');
const devices = createDeviceStore(path.join(process.env.DATA_DIR || path.join(ROOT, 'data'), 'devices.json'));

let dockerDown = false;

async function readStatus() {
  const [host, config, containers, deviceList] = await Promise.all([
    readHost(),
    readConfig(CONFIG),
    // Without Docker the server values must still be shown.
    readContainers().then((list) => {
      dockerDown = false;
      return list;
    }, (err) => {
      if (!dockerDown) console.error('Docker is not reachable:', err.cause?.message || err.message);
      dockerDown = true;
      return null;
    }),
    devices.list().catch((err) => {
      console.error('Cannot read devices:', err.message);
      return null;
    }),
  ]);
  return {
    host,
    services: containers && applyConfig(containers, config.services),
    devices: deviceList,
    configError: config.error,
  };
}

async function readJson(req) {
  let body = '';
  for await (const chunk of req.setEncoding('utf8')) {
    body += chunk;
    if (body.length > MAX_BODY) throw new InputError('Too much data.', 413);
  }
  try {
    return JSON.parse(body);
  } catch {
    throw new InputError('Invalid data.');
  }
}

// Other websites open in the same browser must not change anything here.
function isOwnPage(req) {
  return URL.canParse(req.headers.origin || '') && new URL(req.headers.origin).host === req.headers.host;
}

async function changeDevices(req, url) {
  if (!isOwnPage(req)) throw new InputError('Not allowed.', 403);
  const id = url.match(/^\/api\/devices\/([\w-]+)$/)?.[1];
  if (req.method === 'POST' && url === '/api/devices') return devices.add(await readJson(req));
  if (req.method === 'PUT' && id) return devices.update(id, await readJson(req));
  if (req.method === 'DELETE' && id) return devices.remove(id);
  throw new InputError('Not found.', 404);
}

async function handle(req, res) {
  const send = (status, type, body, cache = 'no-cache') => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Cache-Control': cache });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const sendJson = (status, value) => send(status, 'application/json', JSON.stringify(value), 'no-store');
  const url = req.url.split('?')[0];

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    try {
      return sendJson(200, await changeDevices(req, url));
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      return sendJson(err.status, { error: err.message });
    }
  }
  if (url === '/api/status') return sendJson(200, await readStatus());
  if (Object.hasOwn(FILES, url)) {
    const [file, type, cache] = FILES[url];
    return send(200, type, await fs.readFile(path.join(PUBLIC, file)), cache);
  }
  return send(404, 'text/plain', 'Not found');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(req.method, req.url, err);
    if (!res.headersSent) res.writeHead(500, HEADERS);
    res.end();
  });
});

server.listen(PORT, () => console.log(`Holocron is running on port ${PORT}`));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
