import { texts } from './texts.js';
import { $, fill, el, icon, patch } from './dom.js';
import { setDevices, onDevicesChanged } from './devices.js';

const REFRESH_MS = 3000;
const TIMEOUT_MS = 8000;
const CHECK_MS = 30000;
const CHECK_TIMEOUT_MS = 5000;
const ICONS = { good: '✓', warning: '!', critical: '✕', off: '–' };

const percent = (n) => `${Math.round(n)}%`;

function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

function duration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  return `${m} min`;
}

// Bars stay in the accent colour and only change when something is getting full.
const fullness = (p) => (p >= 95 ? 'critical' : p >= 85 ? 'warning' : '');

function card(title, value) {
  const node = el('div', 'card');
  node.append(el('h3', '', title), el('p', 'value', value ?? texts.unavailable));
  return node;
}

function meter(p, label, level = '') {
  const node = el('div', `meter ${level}`);
  node.setAttribute('role', 'meter');
  node.setAttribute('aria-label', label);
  node.setAttribute('aria-valuemin', 0);
  node.setAttribute('aria-valuemax', 100);
  node.setAttribute('aria-valuenow', Math.round(p));
  const bar = el('div');
  bar.style.width = `${p}%`;
  node.append(bar);
  return node;
}

function status(level, text, className = '') {
  const node = el('p', `${className} status ${level}`, text);
  node.dataset.icon = ICONS[level];
  return node;
}

function cpuCard(cpu) {
  const node = card(texts.cpu, cpu && percent(cpu.percent));
  if (cpu) {
    node.append(meter(cpu.percent, texts.cpu), el('p', 'detail', fill(texts.threads, { n: cpu.threads })));
    if (cpu.model) node.title = cpu.model;
  }
  return node;
}

function memoryCard(memory) {
  const p = memory && (memory.used / memory.total) * 100;
  const node = card(texts.memory, memory && percent(p));
  if (memory) {
    node.append(
      meter(p, texts.memory, fullness(p)),
      el('p', 'detail', fill(texts.usedOf, { used: bytes(memory.used), total: bytes(memory.total) })),
    );
  }
  return node;
}

function temperatureCard(t) {
  const node = card(texts.temperature, t == null ? null : `${Math.round(t)} °C`);
  if (t != null) {
    node.append(t >= 90 ? status('critical', texts.tempHot)
      : t >= 80 ? status('warning', texts.tempWarm)
        : status('good', texts.tempOk));
  }
  return node;
}

function uptimeCard(uptime) {
  const node = card(texts.uptime, uptime == null ? null : duration(uptime));
  if (uptime != null) {
    const date = new Date(Date.now() - uptime * 1000)
      .toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    node.append(el('p', 'detail', fill(texts.since, { date })));
  }
  return node;
}

function diskCard({ id, usage }) {
  const name = texts.disks[id] || id;
  const node = card(name, usage && percent(usage.percent));
  if (usage) {
    node.append(
      meter(usage.percent, name, fullness(usage.percent)),
      el('p', 'detail', fill(texts.freeOf, { free: bytes(usage.free), total: bytes(usage.total) })),
    );
  }
  return node;
}

const RAID_LEVELS = { ok: 'good', checking: 'good', rebuilding: 'warning', degraded: 'critical', inactive: 'critical' };

function raidCards(raid) {
  if (!raid) return [card(texts.raid, null)];
  if (!raid.length) {
    const node = el('div', 'card');
    node.append(el('h3', '', texts.raid), status('critical', texts.raidNone));
    return [node];
  }
  return raid.map((array) => {
    const node = el('div', 'card');
    const title = [texts.raid, array.level?.replace('raid', ''), `(${array.name})`].filter(Boolean).join(' ');
    node.append(el('h3', '', title), status(RAID_LEVELS[array.state], texts.raidStates[array.state], 'value'));
    if (array.progress != null) {
      node.append(meter(array.progress, texts.raidStates[array.state]));
      const parts = [fill(texts.raidProgress, { percent: `${array.progress}%` })];
      if (array.minutesLeft != null) parts.push(fill(texts.raidTimeLeft, { time: duration(array.minutesLeft * 60) }));
      node.append(el('p', 'detail', parts.join(', ')));
    }
    if (array.expected != null) node.append(el('p', 'detail', fill(texts.raidDisks, array)));
    if (array.failed.length) node.append(el('p', 'detail', fill(texts.raidFailed, { disks: array.failed.join(', ') })));
    return node;
  });
}

const SERVICE_LEVELS = {
  running: 'good', silent: 'critical', starting: 'warning', unhealthy: 'critical', paused: 'warning',
  restarting: 'critical', stopped: 'off', crashed: 'critical', created: 'off',
};

function openButton(name, href) {
  const node = el('a', 'button');
  node.href = href;
  node.target = '_blank';
  node.rel = 'noopener';
  node.setAttribute('aria-label', fill(texts.openLabel, { name }));
  node.append(el('span', '', texts.open), icon('open'));
  return node;
}

function entryCard({ name, icon: emoji, description }, href) {
  const node = el('div', 'card entry');
  const head = el('div', 'head');
  const box = el('span', 'emblem', emoji || [...name][0].toUpperCase());
  box.setAttribute('aria-hidden', 'true');
  const title = el('div');
  title.append(el('h3', '', name));
  if (description) title.append(el('p', 'detail', description));
  head.append(box, title);
  if (href) head.append(openButton(name, href));
  node.append(head);
  return node;
}

function deviceCard(device) {
  const node = entryCard(device, device.url);
  const row = el('div', 'device-row');
  const button = (action, label) => {
    const b = el('button', 'button icon-only quiet');
    b.dataset.action = action;
    b.dataset.id = device.id;
    b.setAttribute('aria-label', fill(label, device));
    b.title = fill(label, device);
    b.append(icon(action));
    return b;
  };
  row.append(
    el('span', 'detail', device.url.replace(/^http:\/\//, '').replace(/\/$/, '')),
    button('edit', texts.editLabel), button('delete', texts.deleteLabel),
  );
  node.append(row);
  return node;
}

function renderDevices(devices) {
  setDevices(devices || []);
  patch($('devices'), devices?.length
    ? devices.map(deviceCard)
    : [devices ? el('p', 'detail', texts.devicesNone) : status('warning', texts.devicesUnavailable)]);
}

// The cube at the top sums up what the cards below report.
function renderSummary() {
  const affected = (level) => new Set([...document.querySelectorAll(`#content .${level}`)]
    .map((node) => node.closest('.card') || node)).size;
  const problems = affected('critical');
  const warnings = affected('warning');
  $('core').className = `core ${problems ? 'alarm' : warnings ? 'caution' : ''}`;
  $('summary').textContent = problems ? (problems === 1 ? texts.oneProblem : fill(texts.problems, { n: problems }))
    : warnings ? (warnings === 1 ? texts.oneWarning : fill(texts.warnings, { n: warnings }))
      : texts.allGood;
}

// The services use the same host name as this page, so the links work
// at home as well as through Tailscale.
const address = ({ url, port, path }) => url
  || (port && `http://${location.hostname}:${port}/${(path || '').replace(/^\//, '')}`);

// A container can run while the program inside hangs. So the page asks every
// service for a sign of life. What it answers does not matter.
const checks = new Map();

async function check(url) {
  const last = checks.get(url) || { failures: 0, next: 0 };
  if (Date.now() < last.next) return;
  checks.set(url, { ...last, next: Infinity });
  let failures = 0;
  try {
    await fetch(url, {
      method: 'HEAD', mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
  } catch {
    failures = last.failures + 1;
  }
  // After a failure ask again soon, so a short hiccup causes no alarm.
  checks.set(url, { failures, next: Date.now() + (failures ? 0 : CHECK_MS) });
}

function serviceCard(service, totalMemory) {
  const { name, since, exitCode, cpu, memory } = service;
  const isUp = cpu !== undefined;
  const url = isUp ? address(service) : null;
  let { state } = service;
  if (url) {
    check(url);
    if (state === 'running' && checks.get(url).failures >= 2) state = 'silent';
  }
  const node = entryCard(service, service.link ? url : null);
  const time = since && (exitCode == null
    ? fill(texts.up, { time: since })
    : fill(texts.exitedAgo, { code: exitCode, time: since }));
  node.append(status(SERVICE_LEVELS[state], [texts.containerStates[state], time].filter(Boolean).join(', ')));
  if (isUp) {
    const usage = el('div', 'usage');
    const add = (label, value, p) => {
      const cell = el('div');
      cell.append(el('span', 'label', label), el('span', 'number', value ?? '–'), meter(p || 0, `${name}: ${label}`));
      usage.append(cell);
    };
    add(texts.cpu, cpu == null ? null : `${cpu.toFixed(1)}%`, cpu);
    add(texts.memory, memory == null ? null : bytes(memory), totalMemory ? (memory / totalMemory) * 100 : 0);
    node.append(usage);
  }
  return node;
}

function renderServices(services, totalMemory) {
  if (!services?.length) {
    $('counts').textContent = '';
    patch($('services'), [services
      ? el('p', 'detail', texts.servicesNone)
      : status('critical', texts.servicesUnavailable)]);
    return;
  }
  const up = services.filter((s) => s.cpu !== undefined).length;
  const down = services.length - up;
  $('counts').textContent = [
    fill(texts.countRunning, { n: up }),
    down && fill(texts.countStopped, { n: down }),
  ].filter(Boolean).join(', ');
  patch($('services'), services.map((s) => serviceCard(s, totalMemory)));
}

function render({ host, services, devices, configError }) {
  $('config-error').textContent = configError ? fill(texts.configError, { error: configError }) : '';
  $('config-error').hidden = !configError;
  renderServices(services, host.memory?.total);
  renderDevices(devices);
  $('hostname').textContent = host.hostname || '';
  patch($('server'), [
    cpuCard(host.cpu), memoryCard(host.memory), temperatureCard(host.temperature), uptimeCard(host.uptime),
  ]);
  patch($('storage'), [...host.disks.map(diskCard), ...raidCards(host.raid)]);
  renderSummary();
}

let lastUpdate = null;
let timer = null;
let running = false;
let again = false;

async function refresh() {
  if (running) {
    again = true;
    return;
  }
  running = true;
  again = false;
  clearTimeout(timer);
  try {
    const res = await fetch('/api/status', { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    render(await res.json());
    lastUpdate = new Date();
    $('offline').hidden = true;
    $('content').classList.remove('stale');
    $('content').removeAttribute('aria-busy');
  } catch (err) {
    console.error(err);
    $('offline').textContent = lastUpdate
      ? fill(texts.offline, { time: lastUpdate.toLocaleTimeString('en-GB') })
      : texts.offlineEmpty;
    $('offline').hidden = false;
    $('content').classList.add('stale');
    $('core').className = 'core off';
    $('summary').textContent = '';
  } finally {
    running = false;
    // A tab in the background asks for nothing.
    if (!document.hidden) timer = setTimeout(refresh, again ? 0 : REFRESH_MS);
  }
}

for (const node of document.querySelectorAll('[data-text]')) node.textContent = texts[node.dataset.text];
for (const node of document.querySelectorAll('[data-label]')) {
  node.setAttribute('aria-label', texts[node.dataset.label]);
}
document.title = texts.title;

for (const input of document.querySelectorAll('input[name=theme]')) {
  input.checked = input.value === window.holocronTheme.current();
  input.addEventListener('change', () => window.holocronTheme.set(input.value));
}

onDevicesChanged(refresh);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer);
  else refresh();
});
refresh();
