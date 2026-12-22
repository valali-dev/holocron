import { texts } from './texts.js';

const REFRESH_MS = 3000;
const TIMEOUT_MS = 8000;
const ICONS = { good: '✓', warning: '!', critical: '✕', off: '–' };

const $ = (id) => document.getElementById(id);
const fill = (text, values) => text.replace(/\{(\w+)\}/g, (_, key) => values[key]);
const percent = (n) => `${Math.round(n)}%`;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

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

const CONTAINER_LEVELS = {
  running: 'good', starting: 'warning', unhealthy: 'critical', paused: 'warning',
  restarting: 'critical', stopped: 'off', crashed: 'critical', created: 'off',
};

function containerCard(container, totalMemory) {
  const { name, state, since, exitCode, cpu, memory } = container;
  const node = el('div', 'card service');
  const time = since && (exitCode == null
    ? fill(texts.up, { time: since })
    : fill(texts.exitedAgo, { code: exitCode, time: since }));
  node.append(
    el('h3', '', name),
    status(CONTAINER_LEVELS[state], [texts.containerStates[state], time].filter(Boolean).join(' · ')),
  );
  if (cpu != null || memory != null) {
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

function renderContainers(containers, totalMemory) {
  if (!containers?.length) {
    $('counts').textContent = '';
    $('services').replaceChildren(containers
      ? el('p', 'detail', texts.servicesNone)
      : status('critical', texts.servicesUnavailable));
    return;
  }
  const up = containers.filter((c) => c.cpu !== undefined).length;
  const down = containers.length - up;
  $('counts').textContent = [
    fill(texts.countRunning, { n: up }),
    down && fill(texts.countStopped, { n: down }),
  ].filter(Boolean).join(', ');
  $('services').replaceChildren(...containers.map((c) => containerCard(c, totalMemory)));
}

function render({ host, containers }) {
  $('hostname').textContent = host.hostname || '';
  $('server').replaceChildren(
    cpuCard(host.cpu), memoryCard(host.memory), temperatureCard(host.temperature), uptimeCard(host.uptime),
  );
  renderContainers(containers, host.memory?.total);
  $('storage').replaceChildren(...host.disks.map(diskCard), ...raidCards(host.raid));
}

let lastUpdate = null;
let timer = null;
let running = false;

async function refresh() {
  if (running) return;
  running = true;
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
    $('content').classList.toggle('stale', true);
  } finally {
    running = false;
    // A tab in the background asks for nothing.
    if (!document.hidden) timer = setTimeout(refresh, REFRESH_MS);
  }
}

for (const node of document.querySelectorAll('[data-text]')) node.textContent = texts[node.dataset.text];
document.title = texts.title;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer);
  else refresh();
});
refresh();
