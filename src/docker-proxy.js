// Runs in its own container and is the only part with access to Docker.
// It passes on exactly the requests below. Everything else is refused, above
// all commands and logs. The container details contain passwords, so only the
// few fields of "pickState" leave this file.
import http from 'node:http';

const SOCKET = process.env.DOCKER_SOCKET || '/var/run/docker.sock';
const PORT = Number(process.env.PORT) || 2375;

export function dockerPath(method, url) {
  if (method !== 'GET') return null;
  if (url === '/containers') return '/containers/json?all=true';
  const stats = url.match(/^\/containers\/([0-9a-f]{64})\/stats$/);
  if (stats) return `/containers/${stats[1]}/stats?stream=false&one-shot=true`;
  const state = url.match(/^\/containers\/([0-9a-f]{64})\/state$/);
  if (state) return `/containers/${state[1]}/json`;
  return null;
}

// Why a container stopped.
export function pickState(details) {
  const { State: state = {}, RestartCount: restarts = 0 } = details;
  const time = Date.parse(state.FinishedAt);
  return {
    exitCode: state.ExitCode ?? null,
    oomKilled: Boolean(state.OOMKilled),
    error: (state.Error || '').slice(0, 300) || null,
    finishedAt: time > 0 ? new Date(time).toISOString() : null, // year 1 means never
    restarts,
    healthOutput: (state.Health?.Log?.at(-1)?.Output || '').trim().slice(0, 300) || null,
  };
}

function sendState(answer, res) {
  let body = '';
  answer.setEncoding('utf8').on('data', (chunk) => { body += chunk; }).on('end', () => {
    try {
      const state = JSON.stringify(pickState(JSON.parse(body)));
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(state);
    } catch {
      res.writeHead(502).end();
    }
  });
}

export function createProxy(socketPath) {
  return http.createServer((req, res) => {
    const path = dockerPath(req.method, req.url);
    if (!path) {
      res.writeHead(403).end();
      return;
    }
    const request = http.get({ socketPath, path, headers: { Host: 'docker' }, timeout: 5000 }, (answer) => {
      answer.on('error', () => res.destroy());
      if (req.url.endsWith('/state') && answer.statusCode === 200) {
        sendState(answer, res);
        return;
      }
      res.writeHead(answer.statusCode, { 'Content-Type': 'application/json' });
      answer.pipe(res);
    });
    request.on('timeout', () => request.destroy(new Error('Docker does not answer')));
    request.on('error', (err) => {
      console.error(err.message);
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end();
    });
    res.on('close', () => request.destroy());
  });
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const server = createProxy(SOCKET);
  server.listen(PORT, () => console.log(`Docker proxy is running on port ${PORT}`));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
}
