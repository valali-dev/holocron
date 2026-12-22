import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHostReader } from './host.js';
import { createContainerReader } from './containers.js';

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(import.meta.dirname, '../public');

// Only these files are ever served.
const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/texts.js': ['texts.js', 'text/javascript; charset=utf-8'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
};

const HEADERS = {
  'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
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

let dockerDown = false;

async function readStatus() {
  const [host, containers] = await Promise.all([
    readHost(),
    // Without Docker the server values must still be shown.
    readContainers().then((list) => {
      dockerDown = false;
      return list;
    }, (err) => {
      if (!dockerDown) console.error('Docker is not reachable:', err.cause?.message || err.message);
      dockerDown = true;
      return null;
    }),
  ]);
  return { host, containers };
}

const API = {
  '/api/status': readStatus,
};

async function handle(req, res) {
  const send = (status, type, body, cache = 'no-cache') => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Cache-Control': cache });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(405, 'text/plain', 'Method not allowed');
  }
  const url = req.url.split('?')[0];
  if (Object.hasOwn(API, url)) {
    return send(200, 'application/json', JSON.stringify(await API[url]()), 'no-store');
  }
  if (Object.hasOwn(FILES, url)) {
    const [file, type] = FILES[url];
    return send(200, type, await fs.readFile(path.join(PUBLIC, file)));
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
