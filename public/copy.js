// Turns the values into plain text and puts it on the clipboard.
import { texts } from './texts.js';
import { $, fill } from './dom.js';
import { percent, bytes, duration } from './format.js';

const TOAST_MS = 2500;

// One "Label: value" per line. Values that do not exist are left out.
const lines = (title, entries) => [
  title,
  ...entries.filter(([, value]) => value != null).map(([label, value]) => `${label}: ${value}`),
].join('\n');

export function serviceText({ id, name, cpu, memory }, { url, text }) {
  return lines(name === id ? name : `${name} (${id})`, [
    [texts.status, text],
    [texts.cpuUsage, cpu == null ? null : `${cpu.toFixed(1)}%`],
    [texts.memoryUsage, memory == null ? null : bytes(memory)],
    [texts.address, url],
  ]);
}

export function systemText({ hostname, cpu, memory, temperature, uptime, disks, raid }) {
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

let timer = null;

export async function copyText(text) {
  let message = texts.copied;
  try {
    if (navigator.clipboard) await navigator.clipboard.writeText(text);
    else copyOldWay(text);
  } catch (err) {
    console.error(err);
    message = texts.copyFailed;
  }
  $('toast').textContent = message;
  clearTimeout(timer);
  timer = setTimeout(() => { $('toast').textContent = ''; }, TOAST_MS);
}
