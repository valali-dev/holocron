import test from 'node:test';
import assert from 'node:assert/strict';
import { parseState, parseStats, cpuShare } from '../src/containers.js';
import { dockerPath } from '../src/docker-proxy.js';

test('states', () => {
  assert.deepEqual(parseState('running', 'Up 3 days'), { state: 'running', since: '3 days' });
  assert.deepEqual(parseState('running', 'Up 3 days (healthy)'), { state: 'running', since: '3 days' });
  assert.deepEqual(parseState('running', 'Up About a minute (unhealthy)'), { state: 'unhealthy', since: 'about a minute' });
  assert.equal(parseState('running', 'Up 2 seconds (health: starting)').state, 'starting');
  assert.deepEqual(parseState('exited', 'Exited (0) 2 hours ago'), { state: 'stopped', since: '2 hours ago', exitCode: 0 });
  assert.equal(parseState('exited', 'Exited (143) 2 hours ago').state, 'stopped');
  assert.equal(parseState('exited', 'Exited (1) 2 hours ago').state, 'crashed');
  assert.equal(parseState('restarting', 'Restarting (1) 5 seconds ago').state, 'restarting');
  assert.equal(parseState('created', 'Created').state, 'created');
});

test('CPU share and memory without file cache', () => {
  const stats = (cpu, system) => parseStats({
    cpu_stats: { cpu_usage: { total_usage: cpu }, system_cpu_usage: system },
    memory_stats: { usage: 1000, stats: { inactive_file: 300 } },
  });
  assert.equal(cpuShare(stats(100, 1000), stats(200, 1400)), 25);
  assert.equal(stats(0, 0).memory, 700);
  // The container was restarted, so its counter began again at 0.
  assert.equal(cpuShare(stats(500, 1000), stats(10, 1400)), 0);
  assert.equal(cpuShare(stats(1, 5), stats(1, 5)), null);
});

test('the proxy lets nothing but the two requests through', () => {
  const id = 'a'.repeat(64);
  assert.equal(dockerPath('GET', '/containers'), '/containers/json?all=true');
  assert.ok(dockerPath('GET', `/containers/${id}/stats`));
  for (const [method, url] of [
    ['POST', '/containers'],
    ['POST', `/containers/${id}/stop`],
    ['DELETE', `/containers/${id}`],
    ['GET', `/containers/${id}/json`],
    ['POST', `/containers/${id}/state`],
    ['GET', `/containers/${id}/logs`],
    ['GET', `/containers/${id}/archive?path=/`],
    ['GET', `/containers/${id}/stats/../json`],
    ['GET', `/containers/${id}/stats?stream=true`],
    ['GET', '/containers/open-webui/stats'],
    ['GET', '/info'],
    ['GET', '/'],
  ]) assert.equal(dockerPath(method, url), null, `${method} ${url}`);
});
