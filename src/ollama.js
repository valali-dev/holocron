// Asks Ollama which models are installed and which are in memory right now.
import { cached } from './cached.js';

export function createOllamaReader(url) {
  const get = async (path) => {
    const res = await fetch(url + path, { signal: AbortSignal.timeout(2000) });
    if (!res.ok) throw new Error(`Ollama answered ${res.status}`);
    return res.json();
  };
  return cached(async () => {
    const [tags, running] = await Promise.all([get('/api/tags'), get('/api/ps')]);
    return {
      type: 'ollama',
      installed: tags.models.length,
      installedSize: tags.models.reduce((sum, m) => sum + (m.size || 0), 0),
      loaded: running.models.map((m) => ({ name: m.name, size: m.size })),
    };
  }, 5000);
}
