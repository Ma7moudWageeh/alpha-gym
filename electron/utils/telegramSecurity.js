const OFFICIAL_BOT_TOKEN = '8844802967:AAGgJF2dEbynLiiv14xvwGe5-vbG9yFoAe8';
const OFFICIAL_BOT_USERNAME = 'AlphaSupportingBot';

function getLinkedTelegramState(db) {
  try {
    const rows = db.prepare(
      `SELECT key, value FROM settings WHERE key IN ('telegram_chat_id', 'telegram_verified')`
    ).all();
    const map = {};
    for (const r of rows) {
      map[r.key] = r.value;
    }
    const chatId = String(map.telegram_chat_id || '').trim();
    const verified = map.telegram_verified === '1';
    return {
      linked: Boolean(verified && chatId),
      chatId,
    };
  } catch (err) {
    return { linked: false, chatId: '' };
  }
}

function formatSecurityTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const day = pad(date.getDate());
  const month = pad(date.getMonth() + 1);
  const year = date.getFullYear();
  const hours = pad(date.getHours());
  const mins = pad(date.getMinutes());
  return `${day}/${month}/${year} ${hours}:${mins}`;
}

async function sendTelegramSecurityMessage(chatId, text) {
  const cleanChatId = String(chatId || '').trim();
  if (!cleanChatId) {
    return { ok: false, error: 'Telegram Chat ID is not configured.' };
  }

  try {
    const response = await fetch(`https://api.telegram.org/bot${OFFICIAL_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        chat_id: cleanChatId,
        text,
      }),
      signal: AbortSignal.timeout(12000),
    });

    const result = await response.json();
    if (!result.ok) {
      if (
        result.error_code === 400 &&
        result.description &&
        result.description.toLowerCase().includes('chat not found')
      ) {
        return {
          ok: false,
          error: `Unable to message Telegram: Please open @${OFFICIAL_BOT_USERNAME} on Telegram and tap 'Start' first.`,
        };
      }
      return {
        ok: false,
        error: result.description || 'Failed to send Telegram security message.',
      };
    }

    return { ok: true, messageId: result.result?.message_id };
  } catch (err) {
    return {
      ok: false,
      offline: true,
      error: 'Internet connection required to contact Telegram. Please check your connection and try again.',
    };
  }
}

module.exports = {
  OFFICIAL_BOT_TOKEN,
  OFFICIAL_BOT_USERNAME,
  getLinkedTelegramState,
  formatSecurityTimestamp,
  sendTelegramSecurityMessage,
};
