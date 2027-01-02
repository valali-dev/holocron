// The list of problems, what caused them and what to do about them.
import { texts } from './texts.js';
import { $, el, fill, patch } from './dom.js';
import { duration } from './format.js';
import { copyText } from './copy.js';
import { request, openDialog, askDelete } from './dialogs.js';

const PAST = 5; // as many past reports are shown at first

let all = [];
let showAll = false;
let shown = null; // the report in the dialog

const when = (seconds) => new Date(seconds * 1000)
  .toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

const period = ({ start, end }) => (end == null
  ? fill(texts.reportSince, { start: when(start), time: duration(Date.now() / 1000 - start) })
  : fill(texts.reportPast, { start: when(start), end: when(end) }));

function card(report) {
  const node = el('div', 'card report');
  const main = el('div');
  const open = report.end == null;
  const line = el('p', `status ${open ? 'critical' : 'off'}`, report.text);
  line.dataset.icon = open ? '✕' : '✓';
  main.append(line, el('p', 'detail', period(report)));
  const button = el('button', 'button', texts.reportDetails);
  button.dataset.report = report.id;
  button.setAttribute('aria-label', fill(texts.reportDetailsLabel, { name: report.text }));
  node.append(main, button);
  return node;
}

export function renderReports(reports) {
  all = reports;
  const open = reports.filter((r) => r.end == null);
  const past = reports.filter((r) => r.end != null);
  const visible = [...open, ...(showAll ? past : past.slice(0, PAST))];
  $('reports-section').classList.toggle('open', open.length > 0);
  $('reports-clear').hidden = !past.length;
  $('reports-more').hidden = past.length <= PAST;
  $('reports-more').textContent = showAll ? texts.reportsLess : fill(texts.reportsAll, { n: reports.length });
  patch($('reports'), visible.length ? visible.map(card) : [el('p', 'detail', texts.reportsNone)]);
}

// The server writes times in UTC, the page shows them in local time.
const localTimes = (text) => text
  .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z/g, (time) => when(Date.parse(time) / 1000));

function block(title, ...content) {
  const node = el('div');
  node.append(el('h3', '', title), ...content);
  return node;
}

async function show(id) {
  let report;
  try {
    const res = await fetch(`/api/reports/${id}`, { signal: AbortSignal.timeout(8000) });
    report = res.ok ? await res.json() : null;
  } catch (err) {
    console.error(err);
    report = { text: texts.offlineEmpty };
  }
  shown = report || { text: texts.reportGone };
  $('report-title').textContent = shown.text;
  const body = [];
  if (shown.start) body.push(el('p', 'detail', period(shown)));
  if (shown.details?.length) {
    body.push(block(texts.reportWhat, ...shown.details.map((text) => el('pre', '', localTimes(text)))));
  }
  if (shown.hint) body.push(block(texts.reportTodo, el('p', '', shown.hint)));
  if (shown.command) {
    const copy = el('button', 'button', texts.reportCopyCommand);
    copy.type = 'button';
    copy.addEventListener('click', () => copyText(shown.command));
    body.push(block(texts.reportCommand, el('pre', '', shown.command), copy));
  }
  $('report-body').replaceChildren(...body);
  $('report-copy').hidden = !shown.start;
  openDialog($('report-dialog'));
}

document.addEventListener('click', (event) => {
  const id = event.target.closest('[data-report]')?.dataset.report;
  if (id) show(id);
});

$('report-copy').addEventListener('click', () => copyText([
  shown.text,
  period(shown),
  ...(shown.details || []).map(localTimes),
  shown.hint && `${texts.reportTodo}: ${shown.hint}`,
  shown.command && `${texts.reportCommand}: ${shown.command}`,
].filter(Boolean).join('\n')));

$('reports-more').addEventListener('click', () => {
  showAll = !showAll;
  renderReports(all);
});

$('reports-clear').addEventListener('click', () => {
  askDelete(texts.reportsClearTitle, texts.reportsClearHint, async () => {
    await request('DELETE', '/api/reports');
    document.dispatchEvent(new Event('holocron-refresh'));
  }, texts.reportsClearButton);
});
