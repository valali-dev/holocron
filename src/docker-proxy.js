// Runs in its own container and is the only part with access to Docker.
// It passes on exactly the two requests below. Everything else is refused,
// above all commands, logs and the container details with their passwords.
import http from 'node:http';

const SOCKET = process.env.DOCKER_SOCKET || '/var/run/docker.sock';
const PORT = Number(process.env.PORT) || 2375;

export function dockerPath(method, url) {
  if (method !== 'GET') return null;
  if (url === '/containers') return '/containers/json?all=true';
  const stats = url.match(/^\/containers\/([0-9a-f]{64})\/stats$/);
  if (stats) return `/containers/${stats[1]}/stats?stream=false&one-shot=true`;
  return null;
}

export function createProxy(socketPath) {
  return http.createServer((req, res) => {
    const path = dockerPath(req.method, req.url);
    if (!path) {
      res.writeHead(403).end();
      return;
    }
    const request = http.get({ socketPath, path, headers: { Host: 'docker' }, timeout: 5000 }, (answer) => {
      res.writeHead(answer.statusCode, { 'Content-Type': 'application/json' });
      answer.pipe(res);
      answer.on('error', () => res.destroy());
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
