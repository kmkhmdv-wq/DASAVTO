/**
 * Lightweight Supabase REST client (no external dependencies).
 * Uses SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) from environment variables.
 */

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  return { url, key };
}

function sbHeaders(key, prefer) {
  const headers = {
    apikey: key,
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json'
  };
  if (prefer) headers.Prefer = prefer;
  return headers;
}

async function sbRequest(table, { method = 'GET', query = '', body = null, prefer = '' } = {}) {
  const cfg = getSupabaseConfig();
  if (!cfg) throw new Error('Supabase не настроен (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)');
  const qs = query ? (query.startsWith('?') ? query : `?${query}`) : '';
  const res = await fetch(`${cfg.url}/rest/v1/${table}${qs}`, {
    method,
    headers: sbHeaders(cfg.key, prefer),
    body: body !== null ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000)
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase ${method} ${table} failed (${res.status}): ${errText}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function sbSelect(table, query = 'select=*') {
  const rows = await sbRequest(table, { method: 'GET', query });
  return Array.isArray(rows) ? rows : [];
}

async function sbInsert(table, payload) {
  const rows = await sbRequest(table, { method: 'POST', body: payload, prefer: 'return=representation' });
  return Array.isArray(rows) ? rows[0] : rows;
}

async function sbUpdate(table, query, patch) {
  const rows = await sbRequest(table, { method: 'PATCH', query, body: patch, prefer: 'return=representation' });
  return Array.isArray(rows) ? rows : [];
}

async function sbDelete(table, query) {
  return sbRequest(table, { method: 'DELETE', query });
}

async function saveWebsiteLeadToSupabase(payload) {
  const cfg = getSupabaseConfig();
  if (!cfg) return { saved: false, reason: 'not_configured' };

  const res = await fetch(`${cfg.url}/rest/v1/website_leads`, {
    method: 'POST',
    headers: {
      apikey: cfg.key,
      Authorization: `Bearer ${cfg.key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation'
    },
    body: JSON.stringify({
      contact_name: String(payload.contact_name || payload.name || '').trim(),
      phone: String(payload.phone || '').trim(),
      body_type: String(payload.body_type || 'Седан').trim(),
      car_condition: String(payload.car_condition || 'Любой').trim(),
      car_interest: String(payload.car_interest || '').trim(),
      down_payment_type: String(payload.down_payment_type || 'Без ПВ').trim(),
      credit_history_note: String(payload.credit_history_note || '').trim(),
      message: String(payload.message || '').trim(),
      source: 'Сайт',
      status: 'new'
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Supabase insert failed (${res.status}): ${errText}`);
  }

  const rows = await res.json();
  return { saved: true, row: Array.isArray(rows) ? rows[0] : rows };
}

async function listWebsiteLeadsFromSupabase(limit = 50) {
  const cfg = getSupabaseConfig();
  if (!cfg) return [];

  const res = await fetch(
    `${cfg.url}/rest/v1/website_leads?select=*&order=created_at.desc&limit=${Number(limit)}`,
    {
      headers: {
        apikey: cfg.key,
        Authorization: `Bearer ${cfg.key}`
      }
    }
  );
  if (!res.ok) return [];
  const rows = await res.json();
  return Array.isArray(rows) ? rows : [];
}

module.exports = {
  getSupabaseConfig,
  sbRequest,
  sbSelect,
  sbInsert,
  sbUpdate,
  sbDelete,
  saveWebsiteLeadToSupabase,
  listWebsiteLeadsFromSupabase
};
