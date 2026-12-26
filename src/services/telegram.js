const { normalizePhone } = require('../utils/crypto');

/**
 * Telegram Bot API notification sender for new CRM / website leads.
 */

function escapeTelegramHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildWhatsAppLink(phone) {
  const digits = normalizePhone(phone);
  if (!digits || digits.length < 10) return null;
  return `https://wa.me/${digits}`;
}

function getTelegramConfig() {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) return null;
  return { token, chatId };
}

function buildTelegramMessagePayload(leadPayload, meta = {}) {
  const phoneRaw = String(leadPayload.phone || '').trim();
  const waUrl = buildWhatsAppLink(phoneRaw);

  const lines = [
    `<b>Новая заявка — DAS AVTO.KZ</b>`,
    meta.is_duplicate ? `<b>Статус:</b> Повторное обращение (дубль #${meta.lead_id})` : `<b>Заявка:</b> #${meta.lead_id || '—'}`,
    `<b>Канал:</b> ${escapeTelegramHtml(leadPayload.channel || 'Сайт')}`,
    `<b>Имя:</b> ${escapeTelegramHtml(leadPayload.contact_name || leadPayload.name || 'Не указано')}`,
    `<b>Телефон:</b> ${escapeTelegramHtml(phoneRaw || 'Не указан')}`,
    waUrl ? `<b>WhatsApp:</b> <a href="${waUrl}">${waUrl}</a>` : null,
    leadPayload.car_interest ? `<b>Авто:</b> ${escapeTelegramHtml(leadPayload.car_interest)}` : null,
    leadPayload.body_type ? `<b>Кузов:</b> ${escapeTelegramHtml(leadPayload.body_type)} (${escapeTelegramHtml(leadPayload.car_condition || 'Любой')})` : null,
    leadPayload.down_payment_type ? `<b>ПВ:</b> ${escapeTelegramHtml(leadPayload.down_payment_type)}` : null,
    leadPayload.credit_history_note ? `<b>Кредитная история:</b> ${escapeTelegramHtml(leadPayload.credit_history_note)}` : null,
    leadPayload.message ? `<b>Комментарий:</b> ${escapeTelegramHtml(leadPayload.message)}` : null
  ].filter(Boolean);

  const body = {
    text: lines.join('\n'),
    parse_mode: 'HTML',
    disable_web_page_preview: true
  };

  if (waUrl) {
    body.reply_markup = {
      inline_keyboard: [[{ text: 'Написать в WhatsApp', url: waUrl }]]
    };
  }

  return body;
}

async function sendTelegramLeadNotification(leadPayload, meta = {}, options = {}) {
  const cfg = getTelegramConfig();
  if (!cfg) return { sent: false, reason: 'not_configured' };

  const payload = buildTelegramMessagePayload(leadPayload, meta);
  const maxAttempts = Number(options.retries ?? 3);
  const url = `https://api.telegram.org/bot${cfg.token}/sendMessage`;
  const bodyStr = JSON.stringify({
    chat_id: cfg.chatId,
    ...payload
  });

  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: bodyStr,
        signal: AbortSignal.timeout(8000)
      });

      const data = await res.json();
      if (res.ok && data.ok) {
        return { sent: true, message_id: data.result?.message_id || null };
      }

      lastError = new Error(`Telegram sendMessage failed (${res.status}): ${data.description || 'unknown error'}`);
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable || attempt === maxAttempts) break;
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts) break;
    }

    await new Promise((r) => setTimeout(r, 400 * attempt));
  }

  throw lastError || new Error('Telegram sendMessage failed');
}

module.exports = {
  buildWhatsAppLink,
  buildTelegramMessagePayload,
  getTelegramConfig,
  sendTelegramLeadNotification
};
