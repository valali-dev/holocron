// Reads the values of the server itself. /proc and /sys inside a container
// show CPU, memory, uptime, temperature and RAID of the host, so no extra
// rights are needed.
import fs from 'node:fs/promises';
import path from 'node:path';

const CACHE_MS = 1500;       // several open tabs share one measurement
const MAX_SAMPLE_AGE = 10000; // older CPU samples would average over too long
const FIRST_SAMPLE_MS = 400;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseCpu(stat) {
  const values = stat.match(/^cpu\s+(.+)$/m)[1].trim().split(/\s+/).map(Number);
  // user nice system idle iowait irq softirq steal
  // (guest time is already part of user)
  const total = values.slice(0, 8).reduce((sum, v) => sum + v, 0);
  const idle = values[3] + (values[4] || 0);
  return { total, idle };
}

export function cpuPercent(before, after) {
  const total = after.total - before.total;
  if (total <= 0) return 0;
  const busy = total - (after.idle - before.idle);
  return Math.min(100, Math.max(0, (busy / total) * 100));
}

export function parseMemory(meminfo) {
  const bytes = (key) => {
    const match = meminfo.match(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm'));
    return match ? Number(match[1]) * 1024 : 0;
  };
  const total = bytes('MemTotal');
  // MemAvailable leaves out the file cache, which Linux frees when needed.
  return {
    total,
    used: total - bytes('MemAvailable'),
    swapTotal: bytes('SwapTotal'),
    swapUsed: bytes('SwapTotal') - bytes('SwapFree'),
  };
}

export function parseMdstat(text) {
  const arrays = [];
  for (const block of text.split(/\n(?=md\S* :)/)) {
    const head = block.match(/^(md\S*) : (\S+)(.*)/);
    if (!head) continue;
    const [, name, activity, rest] = head;
    const level = (rest.match(/\b(raid\d+|linear)\b/) || [])[1] || null;
    const failed = [...rest.matchAll(/(\S+?)\[\d+\]\(F\)/g)].map((m) => m[1]);
    const count = block.match(/\[(\d+)\/(\d+)\]/);
    const expected = count ? Number(count[1]) : null;
    const working = count ? Number(count[2]) : null;
    const progress = block.match(/(recovery|resync|check|repair|reshape)\s*=\s*([\d.]+)%(?:.*?finish=([\d.]+)min)?/);
    const waiting = /(recovery|resync|check|repair|reshape)\s*=\s*(DELAYED|PENDING)/.test(block);

    let state = 'ok';
    if (activity !== 'active') state = 'inactive';
    else if (progress?.[1] === 'recovery') state = 'rebuilding';
    else if (failed.length || (count && working < expected)) state = 'degraded';
    else if (progress || waiting) state = 'checking';

    arrays.push({
      name, level, state, expected, working, failed,
      progress: progress ? Number(progress[2]) : null,
      minutesLeft: progress?.[3] ? Number(progress[3]) : null,
    });
  }
  return arrays;
}

const readText = (file) => fs.readFile(file, 'utf8').then((s) => s.trim());

// One missing value must not take the whole dashboard down.
async function optional(read) {
  try {
    return await read();
  } catch {
    return null;
  }
}

async function readTemperature(sys) {
  const base = path.join(sys, 'class/hwmon');
  for (const entry of await fs.readdir(base)) {
    const dir = path.join(base, entry);
    const chip = await optional(() => readText(path.join(dir, 'name')));
    if (chip !== 'coretemp' && chip !== 'k10temp') continue;
    // temp1 is the whole CPU package, the others are single cores.
    const value = Number(await readText(path.join(dir, 'temp1_input')));
    return Number.isFinite(value) ? value / 1000 : null;
  }
  return null;
}

async function readDisk({ id, probe }) {
  const usage = await optional(async () => {
    const s = await fs.statfs(probe);
    const used = (s.blocks - s.bfree) * s.bsize;
    const free = s.bavail * s.bsize;
    // Same formula as df: space reserved for root counts as neither.
    return { used, free, total: s.blocks * s.bsize, percent: (used / (used + free)) * 100 };
  });
  return { id, usage };
}

export function createHostReader({ proc = '/proc', sys = '/sys', hostnameFile, disks = [] }) {
  let lastCpu = null;
  let cached = null;

  const sampleCpu = async () => ({
    at: Date.now(),
    ...parseCpu(await fs.readFile(path.join(proc, 'stat'), 'utf8')),
  });

  async function readCpu() {
    let before = lastCpu;
    if (!before || Date.now() - before.at > MAX_SAMPLE_AGE) {
      before = await sampleCpu();
      await sleep(FIRST_SAMPLE_MS);
    }
    const after = await sampleCpu();
    lastCpu = after;
    const cpuinfo = await readText(path.join(proc, 'cpuinfo'));
    return {
      percent: cpuPercent(before, after),
      threads: (cpuinfo.match(/^processor\s*:/gm) || []).length,
      model: (cpuinfo.match(/^model name\s*:\s*(.+)$/m) || [])[1] || null,
    };
  }

  async function measure() {
    const [cpu, memory, uptime, temperature, raid, hostname, ...diskList] = await Promise.all([
      optional(readCpu),
      optional(async () => parseMemory(await readText(path.join(proc, 'meminfo')))),
      optional(async () => Number((await readText(path.join(proc, 'uptime'))).split(' ')[0])),
      optional(() => readTemperature(sys)),
      optional(async () => parseMdstat(await readText(path.join(proc, 'mdstat')))),
      optional(() => readText(hostnameFile)),
      ...disks.map(readDisk),
    ]);
    return { hostname, cpu, memory, uptime, temperature, raid, disks: diskList };
  }

  return function read() {
    if (!cached || Date.now() - cached.at > CACHE_MS) {
      const value = measure();
      cached = { at: Date.now(), value };
      value.catch(() => { cached = null; });
    }
    return cached.value;
  };
}
