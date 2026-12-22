// Sends messages to one Telegram chat. The token of the bot is a password:
// it comes from .env and must never appear in a log or an answer.
import { InputError } from './store.js';

const API = process.env.TELEGRAM_API || 'https://api.telegram.org';

export async function callTelegram(token, method, body) {
  let res;
  try {
    res = await fetch(`${API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new InputError('Telegram cannot be reached. Does the server have internet access?', 502);
  }
  const answer = await res.json().catch(() => ({}));
  if (answer.ok) return answer.result;
  if (res.status === 401 || res.status === 404) throw new InputError('Telegram does not accept TELEGRAM_BOT_TOKEN.', 502);
  throw new InputError(`Telegram refused the message: ${answer.description || res.status}`, 502);
}

// null as long as .env has no token and chat
export function createTelegram({ token, chat }) {
  if (!token || !chat) return null;
  return (text) => callTelegram(token, 'sendMessage', { chat_id: chat, text });
}
