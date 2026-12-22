// Shows the ID of every chat that has written to the bot:
//   docker compose exec holocron node src/telegram-id.js
import { callTelegram } from './telegram.js';

const token = process.env.TELEGRAM_BOT_TOKEN;
try {
  if (!token) throw new Error('TELEGRAM_BOT_TOKEN is missing in .env, or Holocron was not restarted after adding it.');
  const chats = new Map();
  for (const update of await callTelegram(token, 'getUpdates', {})) {
    const chat = update.message?.chat;
    if (chat) chats.set(chat.id, chat.title || [chat.first_name, chat.last_name].filter(Boolean).join(' '));
  }
  if (!chats.size) console.log('No messages yet. Open your bot in Telegram, send it any message and try again.');
  for (const [id, name] of chats) console.log(`TELEGRAM_CHAT_ID=${id}    (${name})`);
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
