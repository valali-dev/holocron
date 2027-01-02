import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHostReader } from './host.js';
import { createContainerReader } from './containers.js';
import { readConfig, applyConfig } from './config.js';
import { InputError } from './store.js';
import { createDeviceStore } from './devices.js';
import { createThemeStore } from './themes.js';
import { createHistory, toRows, RANGES } from './history.js';
import { everyMinute } from './minute.js';
import { createAlerts } from './alerts.js';
import { createTelegram } from './telegram.js';
import { createPower } from './power.js';
import { createSettings } from './settings.js';
import { createBackrest, failedReports } from './backrest.js';
import { readCollected, judgeBackups } from './backups.js';
import { createOllamaReader } from './ollama.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.join(import.meta.dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const CONFIG = path.join(ROOT, 'config/services.json');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const DOCKER_PROXY = process.env.DOCKER_PROXY || 'http://docker-proxy:2375';
const COLLECTED = path.join(DATA, 'collected/status.json');
const MAX_BODY = 200000;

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
  '/themes.js': ['themes.js', JS],
  '/history.js': ['history.js', JS],
  '/dialogs.js': ['dialogs.js', JS],
  '/power.js': ['power.js', JS],
  '/reports.js': ['reports.js', JS],
  '/settings.js': ['settings.js', JS],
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

const HOST = {
  hostnameFile: '/host/hostname',
  disks: [
    { id: 'ssd', probe: '/host/hostname' },
    { id: 'hdd', probe: '/host/hdd-probe' },
  ],
};
const readHost = createHostReader(HOST);
const readContainers = createContainerReader(DOCKER_PROXY);
const readOllama = createOllamaReader(process.env.OLLAMA_URL || 'http://ollama:11434');
const devices = createDeviceStore(path.join(DATA, 'devices.json'));
const themes = createThemeStore(path.join(DATA, 'themes.json'));

// Without a history everything else must still work.
let history = null;
try {
  history = createHistory(path.join(DATA, 'history.db'));
} catch (err) {
  console.error('There will be no history:', err.message);
}

const alerts = createAlerts(path.join(DATA, 'alerts.json'), createTelegram({
  token: process.env.TELEGRAM_BOT_TOKEN,
  chat: process.env.TELEGRAM_CHAT_ID,
}));

const settings = createSettings(path.join(DATA, 'settings.json'));
const backrest = createBackrest(path.join(DATA, 'backrest.json'), process.env.REPORT_TOKEN);

const readReports = () => backrest.list().catch((err) => {
  console.error('Cannot read the reports of Backrest:', err.message);
  return null;
});
const lastRestic = (backups) => Math.max(0, ...(backups || []).filter((b) => b.kind === 'restic').map((b) => b.last));

const power = createPower({ pin: process.env.POWEROFF_PIN, file: path.join(DATA, 'poweroff.request') });

// Own readers, so every recorded value is the average of the whole minute.
const minute = { maxSampleAge: 90000 };
const readHostMinute = createHostReader({ ...HOST, ...minute });
const readContainersMinute = createContainerReader(DOCKER_PROXY, minute);

everyMinute(async () => {
  const now = Date.now() / 1000;
  const [host, containers, config, report] = await Promise.all([
    readHostMinute(),
    readContainersMinute().catch(() => null),
    readConfig(CONFIG),
    readCollected(COLLECTED, now),
  ]);
  try {
    history?.add(now, toRows(host, containers));
  } catch (err) {
    console.error('Cannot record the history:', err.message);
  }
  // With a mistake in the config, names and limits would be wrong.
  if (config.error) return;
  const backups = judgeBackups(report, config.backups, now);
  const reports = await readReports();
  await alerts.check({
    host,
    services: containers && applyConfig(containers, config.services),
    backups,
    reports: reports && failedReports(reports, lastRestic(backups)),
  }, await settings.read(config));
});

// Numbers from the services themselves, chosen with "stats" in the config.
async function addStats(services, report) {
  const readers = {
    ollama: () => readOllama().catch(() => null),
    grimoire: () => report?.wiki && { type: 'grimoire', ...report.wiki },
  };
  return Promise.all(services.map(async ({ stats, alerts: _, ...service }) => ({
    ...service,
    stats: service.state === 'running' && Object.hasOwn(readers, stats) ? await readers[stats]() : null,
  })));
}

let dockerDown = false;

// The card shows the newest result of every device that uses Backrest.
function addBackrest(backups, reports) {
  if (!backups) return null;
  const first = backups.find((b) => b.kind === 'restic');
  const failed = failedReports(reports || [], lastRestic(backups));
  return backups.map(({ log, ...backup }) => (backup.id !== first?.id ? backup : {
    ...backup,
    state: failed.length ? 'failed' : backup.state,
    results: (reports || []).filter((r) => /^backup/i.test(r.task)).slice(0, 5)
      .map(({ source, result, at, cause }) => ({ source, result, at, cause: cause?.short ?? null })),
  }));
}

async function readStatus() {
  const now = Date.now() / 1000;
  const [host, config, report, containers, deviceList] = await Promise.all([
    readHost(),
    readConfig(CONFIG),
    readCollected(COLLECTED, now),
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
  const reports = await readReports();
  return {
    host,
    services: containers && await addStats(applyConfig(containers, config.services), report),
    backups: addBackrest(judgeBackups(report, config.backups, now), reports),
    reports: await alerts.reports(),
    devices: deviceList,
    alerts: alerts.state(),
    sshUser: config.sshUser,
    poweroff: power.ready,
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

// What can be switched on and off on the page.
async function readSettings() {
  const config = await readConfig(CONFIG);
  const containers = await readContainers().catch(() => []);
  return {
    settings: await settings.read(config),
    services: applyConfig(containers, config.services).map(({ id, name, icon }) => ({ key: `service/${id}`, name, icon })),
    backups: ['wiki', 'restic'].map((kind) => ({
      key: `backup/${kind}`, name: config.backups[kind]?.name || kind, icon: config.backups[kind]?.icon,
    })),
  };
}

async function change(req, url) {
  // Backrest is no browser page. It proves itself with its token.
  if (req.method === 'POST' && url === '/message') {
    const token = new URLSearchParams(req.url.split('?')[1]).get('token');
    await backrest.receive(token, await readJson(req));
    return {};
  }
  if (!isOwnPage(req)) throw new InputError('Not allowed.', 403);
  if (req.method === 'POST' && url === '/api/alerts/test') {
    if (!alerts.state().ready) throw new InputError('Telegram is not set up yet. The README explains how.');
    if (!await alerts.test()) throw new InputError('Wait a few seconds before the next test.', 429);
    return {};
  }
  if (req.method === 'PUT' && url === '/api/settings') return settings.write(await readJson(req));
  if (req.method === 'DELETE' && url === '/api/reports') {
    await alerts.clearLog();
    await backrest.clear();
    return {};
  }
  if (req.method === 'POST' && url === '/api/poweroff') return power.request((await readJson(req))?.pin);
  const [, kind, id] = url.match(/^\/api\/(devices|themes)(?:\/([\w-]+))?$/) || [];
  const store = { devices, themes }[kind];
  if (store && !id && req.method === 'POST') return store.add(await readJson(req));
  if (store?.update && id && req.method === 'PUT') return store.update(id, await readJson(req));
  if (store && id && req.method === 'DELETE') return store.remove(id);
  throw new InputError('Not found.', 404);
}

function readHistory(query) {
  const range = query.get('range');
  if (!Object.hasOwn(RANGES, range)) throw new InputError('Unknown range.');
  if (!history) throw new InputError('The history is not available. The log of Holocron says why.', 503);
  return history.read(query.get('service') || '', range, Date.now() / 1000);
}

async function handle(req, res) {
  const send = (status, type, body, cache = 'no-cache') => {
    res.writeHead(status, { ...HEADERS, 'Content-Type': type, 'Cache-Control': cache });
    res.end(req.method === 'HEAD' ? undefined : body);
  };
  const sendJson = (status, value) => send(status, 'application/json', JSON.stringify(value), 'no-store');
  const url = req.url.split('?')[0];

  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(200, await change(req, url));
    if (url === '/api/history') return sendJson(200, readHistory(new URLSearchParams(req.url.split('?')[1])));
    if (url === '/api/themes') return sendJson(200, await themes.list());
    if (url === '/api/settings') return sendJson(200, await readSettings());
    const reportId = url.match(/^\/api\/reports\/([\w-]+)$/)?.[1];
    if (reportId) {
      const report = await alerts.report(reportId);
      if (!report) throw new InputError('This report no longer exists.', 404);
      return sendJson(200, report);
    }
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    return sendJson(err.status, { error: err.message });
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
    // The last minutes are still in memory.
    try {
      history?.close();
    } catch (err) {
      console.error('Cannot save the history:', err.message);
    }
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
