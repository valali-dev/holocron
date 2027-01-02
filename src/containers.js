// Lists all containers with their state, CPU and memory use.
import { cached } from './cached.js';

const TIMEOUT_MS = 3000;
const FIRST_SAMPLE_MS = 500;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Docker describes the state only as text, for example
// "Up 3 days (healthy)" or "Exited (137) 2 hours ago".
export function parseState(state, text) {
  if (state === 'running') {
    const health = (text.match(/\((healthy|unhealthy|health: starting)\)/) || [])[1];
    return {
      state: health === 'unhealthy' ? 'unhealthy' : health === 'health: starting' ? 'starting' : 'running',
      since: text.replace(/^Up /, '').replace(/ \(.*\)$/, '').replace(/^(About|Less)/, (w) => w.toLowerCase()),
    };
  }
  if (state === 'exited' || state === 'dead') {
    const match = text.match(/^\w+ \((\d+)\) (.+)$/);
    const exitCode = match ? Number(match[1]) : null;
    // 0 is a normal end, 143 and 137 are what "docker stop" leaves behind.
    const normal = [0, 137, 143].includes(exitCode);
    return { state: normal ? 'stopped' : 'crashed', since: match?.[2] ?? null, exitCode };
  }
  if (state === 'paused' || state === 'restarting') return { state };
  return { state: 'created' };
}

export function parseStats(stats) {
  const { usage, stats: detail } = stats.memory_stats;
  return {
    at: Date.now(),
    cpu: stats.cpu_stats.cpu_usage.total_usage,
    system: stats.cpu_stats.system_cpu_usage,
    // Like "docker stats": without the file cache that Linux frees when needed.
    memory: usage == null ? null : usage - (detail?.inactive_file ?? 0),
  };
}

// Share of the whole server: 100 means all cores are busy.
export function cpuShare(before, after) {
  const system = after.system - before.system;
  if (!(system > 0)) return null;
  return Math.min(100, Math.max(0, ((after.cpu - before.cpu) / system) * 100));
}

// Ports that can be opened from other devices, lowest first.
export function publicPorts(ports = []) {
  const open = ports.filter((p) => p.Type === 'tcp' && p.PublicPort && !/^(127\.|::1$)/.test(p.IP || ''));
  return [...new Set(open.map((p) => p.PublicPort))].sort((a, b) => a - b);
}

export function createContainerReader(proxy, { maxSampleAge = 10000 } = {}) {
  let samples = new Map();

  async function get(path) {
    const res = await fetch(proxy + path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!res.ok) throw new Error(`Docker answered ${res.status} for ${path}`);
    return res.json();
  }

  // A container can disappear between the list and its stats.
  const sample = (id) => get(`/containers/${id}/stats`).then(parseStats).catch(() => null);

  async function sampleAll(ids) {
    return new Map(await Promise.all(ids.map(async (id) => [id, await sample(id)])));
  }

  async function measure() {
    const list = (await get('/containers')).filter((c) => c.Labels?.['holocron.hide'] !== 'true');
    const running = list.filter((c) => c.State === 'running').map((c) => c.Id);

    let before = samples;
    let after = await sampleAll(running);
    const usable = (id) => before.get(id) && Date.now() - before.get(id).at <= maxSampleAge;
    if (!running.every(usable)) {
      before = after;
      await sleep(FIRST_SAMPLE_MS);
      after = await sampleAll(running);
    }
    samples = after;

    // For everything that is not simply running: why?
    const reasons = new Map(await Promise.all(list
      .filter((c) => c.State !== 'created' && parseState(c.State, c.Status).state !== 'running')
      .map(async (c) => [c.Id, await get(`/containers/${c.Id}/state`).catch(() => null)])));

    return list.map((c) => {
      const result = {
        id: (c.Names?.[0] || c.Id.slice(0, 12)).replace(/^\//, ''),
        ports: publicPorts(c.Ports),
        ...parseState(c.State, c.Status),
      };
      const reason = reasons.get(c.Id);
      if (reason) {
        result.reason = reason;
        // Killed for lack of memory looks like "docker stop" otherwise.
        if (reason.oomKilled && result.state === 'stopped') result.state = 'crashed';
      }
      if (c.State === 'running') {
        const now = after.get(c.Id);
        const old = before.get(c.Id);
        result.cpu = now && old ? cpuShare(old, now) : null;
        result.memory = now?.memory ?? null;
      }
      return result;
    });
  }

  return cached(measure);
}
