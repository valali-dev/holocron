import { texts } from './texts.js';
import { fill } from './dom.js';

export function ago(time) {
  const seconds = Date.now() / 1000 - time;
  return seconds < 60 ? texts.justNow : fill(texts.ago, { time: duration(seconds) });
}

export const percent = (n) => `${Math.round(n)}%`;

export function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}

export function duration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  if (d) return `${d} d ${h} h`;
  if (h) return `${h} h ${m} min`;
  return `${m} min`;
}
