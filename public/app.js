import { texts, replaceTexts } from './texts.js';
import { $, fill, el, icon, iconButton, patch, toast } from './dom.js';
import { percent, bytes, duration } from './format.js';
import { copyText, serviceText, systemText, statLines, backupLines, backupState } from './copy.js';
import { setDevices, onDevicesChanged } from './devices.js';
import { request } from './dialogs.js';
import { renderPower, powerNotice } from './power.js';
import { renderReports } from './reports.js';
import './settings.js';
import { showHistory } from './history.js';
import { onThemeChanged, renderThemes } from './themes.js';

const REFRESH_MS = 3000;
const TIMEOUT_MS = 8000;
const CHECK_MS = 30000;
const CHECK_TIMEOUT_MS = 5000;
const ICONS = { good: '✓', warning: '!', critical: '✕', off: '–' };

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
    const b = iconButton(action, fill(label, device));
    b.dataset.action = action;
    b.dataset.id = device.id;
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
  const affected = (level) => new Set([...document.querySelectorAll(`#content section:not(#reports-section) .${level}`)]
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

// Only services that are up have usage values, see src/containers.js.
const isUp = (service) => service.cpu !== undefined;

function serviceStatus(service) {
  const { since, exitCode } = service;
  const url = isUp(service) ? address(service) : null;
  const silent = service.state === 'running' && checks.get(url)?.failures >= 2;
  const state = silent ? 'silent' : service.state;
  const time = since && (exitCode == null
    ? fill(texts.up, { time: since })
    : fill(texts.exitedAgo, { code: exitCode, time: since }));
  return { state, url, text: [texts.containerStates[state], time].filter(Boolean).join(', ') };
}

function serviceCard(service, totalMemory) {
  const { id, name, cpu, memory } = service;
  const { state, url, text } = serviceStatus(service);
  if (url) check(url);
  const node = entryCard(service, service.link ? url : null);
  const row = el('div', 'status-row');
  const past = iconButton('history', fill(texts.historyLabel, { name }));
  past.dataset.history = id;
  const copy = iconButton('copy', fill(texts.copyLabel, { name }));
  copy.dataset.copy = id;
  row.append(status(SERVICE_LEVELS[state], text), past, copy);
  node.append(row);
  if (isUp(service)) {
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
  const lines = statLines(service.stats);
  if (lines.length) {
    const stats = el('div', 'stats');
    stats.append(...lines.map((line) => el('p', 'detail', line)));
    node.append(stats);
  }
  return node;
}

const BACKUP_LEVELS = { failed: 'critical', ok: 'good', old: 'warning', none: 'critical', empty: 'critical', unreadable: 'warning' };

function backupCard(backup) {
  const node = entryCard(backup);
  node.append(
    status(BACKUP_LEVELS[backup.state], backupState(backup)),
    ...backupLines(backup).map((line) => el('p', 'detail', line)),
  );
  return node;
}

function renderBackups(backups) {
  patch($('backups'), backups ? backups.map(backupCard) : [status('warning', texts.backupsUnavailable)]);
}

function renderServices(services, totalMemory) {
  if (!services?.length) {
    $('counts').textContent = '';
    patch($('services'), [services
      ? el('p', 'detail', texts.servicesNone)
      : status('critical', texts.servicesUnavailable)]);
    return;
  }
  const up = services.filter(isUp).length;
  const down = services.length - up;
  $('counts').textContent = [
    fill(texts.countRunning, { n: up }),
    down && fill(texts.countStopped, { n: down }),
  ].filter(Boolean).join(', ');
  patch($('services'), services.map((s) => serviceCard(s, totalMemory)));
}

// Problems with the connection, or what happens after switching off.
function showNotice(text) {
  $('offline').textContent = text || '';
  $('offline').hidden = !text;
}

function render({ host, services, devices, backups, reports, alerts, sshUser, poweroff, configError }) {
  $('config-error').textContent = configError ? fill(texts.configError, { error: configError }) : '';
  $('config-error').hidden = !configError;
  renderServices(services, host.memory?.total);
  renderDevices(devices);
  $('hostname').textContent = host.hostname || '';
  patch($('server'), [
    cpuCard(host.cpu), memoryCard(host.memory), temperatureCard(host.temperature), uptimeCard(host.uptime),
  ]);
  patch($('storage'), [...host.disks.map(diskCard), ...raidCards(host.raid)]);
  renderBackups(backups);
  renderReports(reports);
  renderPower({ sshUser, poweroff });
  $('alerts-state').textContent = !alerts.ready ? texts.alertsOff
    : alerts.error ? fill(texts.alertsFailed, alerts) : texts.alertsReady;
  $('alerts-test').hidden = !alerts.ready;
  $('alerts-choose').hidden = !alerts.ready;
  renderSummary();
}

let latest = null;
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
    latest = await res.json();
    render(latest);
    lastUpdate = new Date();
    showNotice(powerNotice(true));
    $('content').classList.remove('stale');
    $('content').removeAttribute('aria-busy');
  } catch (err) {
    console.error(err);
    showNotice(powerNotice(false) || (lastUpdate
      ? fill(texts.offline, { time: lastUpdate.toLocaleTimeString('en-GB') })
      : texts.offlineEmpty));
    $('content').classList.add('stale');
    $('core').className = 'core off';
    $('summary').textContent = '';
  } finally {
    running = false;
    // A tab in the background asks for nothing.
    if (!document.hidden) timer = setTimeout(refresh, again ? 0 : REFRESH_MS);
  }
}

// The texts of the page itself. The cards get theirs when they are drawn.
function applyTexts() {
  replaceTexts(window.holocronTheme.texts());
  for (const node of document.querySelectorAll('[data-text]')) node.textContent = texts[node.dataset.text];
  for (const node of document.querySelectorAll('[data-label]')) {
    node.setAttribute('aria-label', texts[node.dataset.label]);
  }
  document.title = texts.title;
  renderThemes();
  if (latest) render(latest);
}

applyTexts();
onThemeChanged(applyTexts);
onDevicesChanged(refresh);
document.addEventListener('holocron-refresh', refresh);

$('alerts-test').addEventListener('click', async () => {
  const button = $('alerts-test');
  $('alerts-error').textContent = '';
  button.disabled = true;
  try {
    await request('POST', '/api/alerts/test');
    toast(texts.alertsSent);
  } catch (err) {
    $('alerts-error').textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

document.addEventListener('click', (event) => {
  const id = event.target.closest('[data-history]')?.dataset.history;
  if (id === '') showHistory('', latest?.host.hostname || texts.server);
  else if (id) showHistory(id, latest?.services?.find((s) => s.id === id)?.name || id);
});

document.addEventListener('click', (event) => {
  const id = event.target.closest('[data-copy]')?.dataset.copy;
  if (id == null || !latest) return;
  if (id === '') {
    copyText(systemText(latest.host, latest.backups));
    return;
  }
  const service = latest.services?.find((s) => s.id === id);
  if (service) copyText(serviceText(service, serviceStatus(service)));
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearTimeout(timer);
  else refresh();
});
refresh();
