// Turns the values into plain text and puts it on the clipboard.
import { texts } from './texts.js';
import { fill, toast } from './dom.js';
import { percent, bytes, duration, ago } from './format.js';

// One "Label: value" per line. Values that do not exist are left out.
const lines = (title, entries) => [
  title,
  ...entries.filter(([, value]) => value != null).map(([label, value]) => `${label}: ${value}`),
].join('\n');

// Numbers from the service itself, one text per line.
export function statLines(stats) {
  if (stats?.type === 'grimoire') {
    return [
      fill(texts.statPages, { n: stats.pages, files: stats.assets }),
      stats.lastEdit && fill(texts.statLastEdit, { time: ago(stats.lastEdit) }),
    ].filter(Boolean);
  }
  if (stats?.type === 'ollama') {
    return [
      ...(stats.loaded.length
        ? stats.loaded.map((m) => fill(texts.statLoaded, { name: m.name, size: bytes(m.size) }))
        : [texts.statNoneLoaded]),
      fill(texts.statInstalled, { n: stats.installed, size: bytes(stats.installedSize) }),
    ];
  }
  return [];
}

export function backupLines({ last, count, size, results = [] }) {
  return [
    last && fill(texts.backupLast, { time: ago(last) }),
    count && [
      count === 1 ? texts.backupCountOne : fill(texts.backupCount, { n: count }),
      size && fill(texts.backupSize, { size: bytes(size) }),
    ].filter(Boolean).join(', '),
    ...results.map(({ source, result, at, cause }) => fill(texts.backupResult, {
      name: source || texts.backupSourceNone,
      result: texts.backupResults[result],
      time: ago(at),
      cause: cause && result !== 'ok' ? `, ${cause}` : '',
    })),
  ].filter(Boolean);
}

export const backupState = ({ state, days }) => fill(texts.backupStates[state], { days });

export function serviceText({ id, name, cpu, memory, stats }, { url, text }) {
  return lines(name === id ? name : `${name} (${id})`, [
    [texts.status, text],
    [texts.cpuUsage, cpu == null ? null : `${cpu.toFixed(1)}%`],
    [texts.memoryUsage, memory == null ? null : bytes(memory)],
    [texts.address, url],
  ]).concat(statLines(stats).map((line) => `\n${line}`).join(''));
}

export function systemText({ hostname, cpu, memory, temperature, uptime, disks, raid }, backups) {
  const missing = texts.unavailable;
  return lines(hostname || texts.server, [
    [texts.cpuUsage, cpu ? percent(cpu.percent) : missing],
    [texts.cpu, cpu?.model],
    [texts.memoryUsage, memory ? fill(texts.amount, {
      used: bytes(memory.used), total: bytes(memory.total), percent: percent((memory.used / memory.total) * 100),
    }) : missing],
    [texts.temperature, temperature == null ? missing : `${Math.round(temperature)} °C`],
    [texts.uptime, uptime == null ? missing : duration(uptime)],
    ...disks.map(({ id, usage }) => [texts.disks[id] || id, usage ? fill(texts.diskAmount, {
      used: bytes(usage.used), total: bytes(usage.total), free: bytes(usage.free), percent: percent(usage.percent),
    }) : missing]),
    ...(raid?.length ? raid.map((array) => [`${texts.raid} ${array.name}`, [
      texts.raidStates[array.state],
      array.expected == null ? null : fill(texts.raidDisks, array),
      array.failed.length ? fill(texts.raidFailed, { disks: array.failed.join(', ') }) : null,
    ].filter(Boolean).join(', ')]) : [[texts.raid, raid ? texts.raidNone : missing]]),
    ...(backups || []).map((b) => [`${texts.backups}, ${b.name}`, [backupState(b), ...backupLines(b)].join(', ')]),
  ]);
}

// Browsers offer the modern clipboard only on https pages. Holocron runs on
// plain http, so there the older way with a selected text field is needed.
function copyOldWay(text) {
  const before = document.activeElement;
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  document.body.append(field);
  field.select();
  field.setSelectionRange(0, text.length);
  const done = document.execCommand('copy');
  field.remove();
  before?.focus({ preventScroll: true });
  if (!done) throw new Error('The browser refused to copy');
}

export async function copyText(text) {
  let message = texts.copied;
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(text);
    else copyOldWay(text);
  } catch (err) {
    console.error(err);
    message = texts.copyFailed;
  }
  toast(message);
}
