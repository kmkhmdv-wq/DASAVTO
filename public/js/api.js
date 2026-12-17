export const SOCIAL_LINKS = {
  whatsapp: 'https://wa.me/77769999283',
  whatsappDisplay: '8776-9999-283',
  instagram: 'https://www.instagram.com/dasavto_astana?fqnt=Nno0aWtucXIzY205',
  tiktok: 'https://www.tiktok.com/@dasavto01?_r=1&_t=ZS-9CJ5iC4qxd8'
};

export function buildWhatsAppUrl(phone) {
  let digits = String(phone || '').replace(/\D+/g, '');
  if (!digits) return SOCIAL_LINKS.whatsapp;
  if (digits.length === 11 && digits.startsWith('8')) digits = '7' + digits.slice(1);
  return `https://wa.me/${digits}`;
}

export async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  let body = options.body;
  if (body && typeof body === 'object' && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }

  const res = await fetch(path, {
    ...options,
    headers,
    body,
    credentials: 'same-origin'
  });

  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatMoney(kzt) {
  const num = Number(kzt || 0);
  if (!num) return 'Не указана';
  return new Intl.NumberFormat('ru-RU').format(num) + ' ₸';
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const clean = String(iso).replace('T', ' ').slice(0, 16);
  return clean;
}
