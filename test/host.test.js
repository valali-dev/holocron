import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseCpu, cpuPercent, parseMemory, parseMdstat, createHostReader } from '../src/host.js';

const HEALTHY = `Personalities : [raid1]
md0 : active raid1 sdb[1] sda[0]
      3906886464 blocks super 1.2 [2/2] [UU]
      bitmap: 0/30 pages [0KB], 65536KB chunk

unused devices: <none>
`;

test('CPU load comes from the difference of two samples', () => {
  const a = parseCpu('cpu  100 0 100 800 0 0 0 0 50 0\ncpu0 1 1 1 1\n');
  const b = parseCpu('cpu  125 0 125 850 0 0 0 0 99 0\ncpu0 1 1 1 1\n');
  assert.deepEqual(a, { total: 1000, idle: 800 });
  assert.equal(cpuPercent(a, b), 50);
  assert.equal(cpuPercent(a, a), 0);
});

test('file cache does not count as used memory', () => {
  const m = parseMemory('MemTotal: 1000 kB\nMemFree: 100 kB\nMemAvailable: 700 kB\nSwapTotal: 50 kB\nSwapFree: 40 kB\n');
  assert.deepEqual(m, { total: 1024000, used: 307200, swapTotal: 51200, swapUsed: 10240 });
});

test('RAID: healthy', () => {
  const [md] = parseMdstat(HEALTHY);
  assert.equal(md.name, 'md0');
  assert.equal(md.level, 'raid1');
  assert.equal(md.state, 'ok');
  assert.equal(md.working, 2);
});

test('RAID: failed disk', () => {
  const [md] = parseMdstat(HEALTHY.replace('sdb[1]', 'sdb[1](F)').replace('[2/2] [UU]', '[2/1] [U_]'));
  assert.equal(md.state, 'degraded');
  assert.deepEqual(md.failed, ['sdb']);
});

test('RAID: disk gone without a trace', () => {
  const [md] = parseMdstat(HEALTHY.replace('sdb[1] ', '').replace('[2/2] [UU]', '[2/1] [U_]'));
  assert.equal(md.state, 'degraded');
});

test('RAID: rebuilding and monthly check', () => {
  const line = '      [==>..................]  recovery = 12.6% (492/3906) finish=337.5min speed=168K/sec\n';
  const [rebuild] = parseMdstat(HEALTHY.replace('[2/2] [UU]\n', `[2/1] [U_]\n${line}`));
  assert.equal(rebuild.state, 'rebuilding');
  assert.equal(rebuild.progress, 12.6);
  assert.equal(rebuild.minutesLeft, 337.5);
  const [check] = parseMdstat(HEALTHY.replace('[UU]\n', `[UU]\n${line.replace('recovery', 'check')}`));
  assert.equal(check.state, 'checking');
  // A check on an array that already lost a disk must still raise the alarm.
  const [bad] = parseMdstat(HEALTHY.replace('[2/2] [UU]\n', `[2/1] [U_]\n${line.replace('recovery', 'check')}`));
  assert.equal(bad.state, 'degraded');
});

test('RAID: inactive, several arrays, none', () => {
  const two = parseMdstat(`${HEALTHY}md1 : inactive sdc[0](S)\n      100 blocks super 1.2\n`);
  assert.deepEqual(two.map((a) => a.state), ['ok', 'inactive']);
  assert.deepEqual(parseMdstat('Personalities :\nunused devices: <none>\n'), []);
});

test('reader works with a fake server and survives missing files', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'holocron-'));
  const write = async (file, text) => {
    await fs.mkdir(path.dirname(path.join(dir, file)), { recursive: true });
    await fs.writeFile(path.join(dir, file), text);
  };
  await write('proc/stat', 'cpu  1 0 1 8 0 0 0 0\n');
  await write('proc/cpuinfo', 'processor : 0\nmodel name : Test CPU\nprocessor : 1\n');
  await write('proc/uptime', '3600.5 100\n');
  await write('proc/mdstat', HEALTHY);
  await write('sys/class/hwmon/hwmon0/name', 'nvme\n');
  await write('sys/class/hwmon/hwmon0/temp1_input', '30000\n');
  await write('sys/class/hwmon/hwmon1/name', 'coretemp\n');
  await write('sys/class/hwmon/hwmon1/temp1_input', '47000\n');
  const read = createHostReader({
    proc: path.join(dir, 'proc'),
    sys: path.join(dir, 'sys'),
    hostnameFile: path.join(dir, 'missing'),
    disks: [{ id: 'ssd', probe: dir }, { id: 'hdd', probe: path.join(dir, 'missing') }],
  });
  const host = await read();
  assert.equal(host.temperature, 47);
  assert.equal(host.uptime, 3600.5);
  assert.equal(host.cpu.threads, 2);
  assert.equal(host.raid[0].state, 'ok');
  assert.equal(host.memory, null);
  assert.equal(host.hostname, null);
  assert.ok(host.disks[0].usage.total > 0);
  assert.equal(host.disks[1].usage, null);
  assert.equal(read(), read(), 'calls close together share one measurement');
  await fs.rm(dir, { recursive: true });
});
