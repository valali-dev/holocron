// The charts with the recorded values of the server or of one service.
import { texts } from './texts.js';
import { $, el, fill, svg } from './dom.js';
import { bytes } from './format.js';
import { openDialog } from './dialogs.js';

const RANGES = ['1h', '24h', '7d', '30d'];
const REFRESH_MS = 60000;
const HEIGHT = 150;
const TOP = 8;
const BOTTOM = 22;
const LEFT = 52;
const RIGHT = 10;

const dialog = $('history-dialog');
let scope = '';
let range = '24h';
let data = null;
let error = null;
let timer = null;
let request = 0;

// Highest value of the axis: a round number a bit above the data.
function roundUp(value) {
  const power = 10 ** Math.floor(Math.log10(value));
  return [1, 2, 4, 5, 8, 10].find((n) => n * power >= value) * power;
}

function roundUpBytes(value) {
  const power = 2 ** Math.max(20, Math.floor(Math.log2(Math.max(1, value))));
  return [1, 1.5, 2].find((n) => n * power >= value) * power;
}

function describe(metric, highest) {
  if (metric === 'temperature') return { min: 20, max: 100, format: (v) => `${Math.round(v)} °C` };
  if (metric === 'memory' && scope) return { min: 0, max: roundUpBytes(highest), format: bytes };
  if (!scope) return { min: 0, max: 100, format: (v) => `${Math.round(v)}%` };
  return { min: 0, max: roundUp(Math.max(1, highest)), format: (v) => `${v.toFixed(1)}%` };
}

const clock = (d) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const day = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

// Labels at round local times, as many as there is room for.
function timeLabels(from, to, width) {
  const room = Math.max(2, Math.floor(width / 55));
  const hours = (to - from) / 3600;
  const labels = [];
  if (hours <= 1.1) {
    const step = [10, 15, 20, 30].find((m) => 60 / m <= room) || 30;
    for (let t = Math.ceil(from / (step * 60)) * step * 60; t <= to; t += step * 60) labels.push([t, clock(new Date(t * 1000))]);
    return labels;
  }
  const oneDay = hours < 30;
  const step = oneDay ? [3, 4, 6, 12].find((h) => 24 / h <= room) || 12 : [1, 2, 4, 5, 7, 10].find((d) => hours / 24 / d <= room) || 15;
  const date = new Date(from * 1000);
  date.setHours(0, 0, 0, 0);
  for (; date / 1000 <= to; oneDay ? date.setHours(date.getHours() + step) : date.setDate(date.getDate() + step)) {
    if (date / 1000 >= from) labels.push([date / 1000, oneDay ? clock(date) : day(date)]);
  }
  return labels;
}

// A new part starts wherever values are missing, so gaps stay visible.
function split(points, step) {
  const parts = [];
  for (const point of points) {
    const part = parts.at(-1);
    if (part && point[0] - part.at(-1)[0] <= step * 1.5) part.push(point);
    else parts.push([point]);
  }
  return parts;
}

function chart(metric, points, { from, to, step }, width) {
  const title = { cpu: texts.cpu, memory: texts.memory, temperature: texts.temperature }[metric];
  const { min, max, format } = describe(metric, Math.max(...points.map((p) => p[1])));
  const x = (t) => LEFT + ((t - from) / (to - from)) * (width - LEFT - RIGHT);
  const y = (v) => TOP + (1 - (Math.min(max, Math.max(min, v)) - min) / (max - min)) * (HEIGHT - TOP - BOTTOM);
  const at = (n) => n.toFixed(1);

  const summary = fill(texts.historySummary, {
    average: format(points.reduce((sum, p) => sum + p[1], 0) / points.length),
    peak: format(Math.max(...points.map((p) => p[2]))),
  });
  const info = el('span', '', summary);
  const caption = el('figcaption');
  caption.append(el('strong', '', title), info);

  const image = svg('svg', { viewBox: `0 0 ${width} ${HEIGHT}`, role: 'img', 'aria-label': `${title}: ${summary}` });
  for (const value of [min, (min + max) / 2, max]) {
    const label = svg('text', { x: LEFT - 8, y: y(value) + 4, 'text-anchor': 'end' }, format(value));
    image.append(svg('line', { class: 'grid-line', x1: LEFT, x2: width - RIGHT, y1: y(value), y2: y(value) }), label);
  }
  for (const [t, label] of timeLabels(from, to, width - LEFT)) {
    if (x(t) < LEFT + 8 || x(t) > width - 22) continue;
    image.append(svg('text', { x: at(x(t)), y: HEIGHT - 4, 'text-anchor': 'middle' }, label));
  }
  for (const part of split(points, step)) {
    if (part.length === 1) {
      image.append(svg('circle', { class: 'dot', cx: at(x(part[0][0])), cy: at(y(part[0][1])), r: 2 }));
      continue;
    }
    const line = part.map((p) => `${at(x(p[0]))},${at(y(p[1]))}`).join(' ');
    image.append(
      svg('polygon', { class: 'area', points: `${at(x(part[0][0]))},${y(min)} ${line} ${at(x(part.at(-1)[0]))},${y(min)}` }),
      svg('polyline', { class: 'line', points: line }),
    );
  }

  const cursor = svg('g', { visibility: 'hidden' });
  const cursorLine = svg('line', { class: 'cursor', y1: TOP, y2: HEIGHT - BOTTOM });
  const cursorDot = svg('circle', { class: 'cursor-dot', r: 5 });
  cursor.append(cursorLine, cursorDot);
  image.append(cursor);

  const node = el('figure', 'chart');
  node.append(caption, image);
  return {
    node,
    image,
    timeAt: (clientX) => {
      const box = image.getBoundingClientRect();
      return from + (((clientX - box.left) / box.width) * width - LEFT) / (width - LEFT - RIGHT) * (to - from);
    },
    // Shows the value closest to this time, null shows the summary again.
    point(time) {
      const p = time == null ? null : points.reduce((a, b) => (Math.abs(b[0] - time) < Math.abs(a[0] - time) ? b : a));
      cursor.setAttribute('visibility', p ? 'visible' : 'hidden');
      info.textContent = summary;
      if (!p) return;
      cursorLine.setAttribute('x1', x(p[0]));
      cursorLine.setAttribute('x2', x(p[0]));
      cursorDot.setAttribute('cx', x(p[0]));
      cursorDot.setAttribute('cy', y(p[1]));
      const date = new Date(p[0] * 1000);
      info.textContent = fill(texts.historyPoint, {
        time: to - from > 90000 ? `${day(date)}, ${clock(date)}` : clock(date), value: format(p[1]),
      }) + (step > 60 ? fill(texts.historyPeak, { peak: format(p[2]) }) : '');
    },
  };
}

function draw() {
  for (const button of $('ranges').children) {
    const on = button.dataset.range === range;
    button.classList.toggle('primary', on);
    button.setAttribute('aria-pressed', on);
    button.textContent = texts.historyRanges[button.dataset.range];
  }
  const metrics = Object.entries(data?.metrics || {});
  if (error || !metrics.length) {
    $('charts').replaceChildren(el('p', error ? 'form-error' : 'detail', error || (data ? texts.historyNone : '')));
    return;
  }
  const width = Math.max(260, Math.floor($('charts').clientWidth));
  const charts = metrics.map(([metric, points]) => chart(metric, points, data, width));
  for (const { image, timeAt } of charts) {
    // All charts show the same moment.
    const move = (event) => charts.forEach((c) => c.point(timeAt(event.clientX)));
    image.addEventListener('pointermove', move);
    image.addEventListener('pointerdown', move);
    image.addEventListener('pointerleave', () => charts.forEach((c) => c.point(null)));
  }
  $('charts').replaceChildren(...charts.map((c) => c.node));
  if (metrics.some(([, points]) => split(points, data.step).length > 1)) {
    $('charts').append(el('p', 'detail', texts.historyGaps));
  }
}

async function load() {
  clearTimeout(timer);
  const own = ++request;
  $('charts').setAttribute('aria-busy', 'true');
  let answer = null;
  let problem = null;
  try {
    const res = await fetch(`/api/history?${new URLSearchParams({ service: scope, range })}`, { signal: AbortSignal.timeout(8000) });
    answer = await res.json();
    if (!res.ok) throw new Error(answer.error);
  } catch (err) {
    console.error(err);
    problem = err instanceof TypeError || err.name === 'TimeoutError' ? texts.offlineEmpty : err.message;
  }
  // Another range was chosen or the dialog was closed in the meantime.
  if (own !== request || !dialog.open) return;
  data = problem ? null : answer;
  error = problem;
  $('charts').removeAttribute('aria-busy');
  draw();
  timer = setTimeout(load, REFRESH_MS);
}

export function showHistory(id, name) {
  scope = id;
  data = null;
  error = null;
  $('history-title').textContent = fill(texts.historyTitle, { name });
  openDialog(dialog);
  draw();
  load();
}

for (const name of RANGES) {
  const button = el('button', 'button');
  button.type = 'button';
  button.dataset.range = name;
  button.addEventListener('click', () => {
    range = name;
    draw();
    load();
  });
  $('ranges').append(button);
}

dialog.addEventListener('close', () => clearTimeout(timer));
window.addEventListener('resize', () => { if (dialog.open && data) draw(); });
