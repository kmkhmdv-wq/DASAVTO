/**
 * Lightweight Supabase REST client (no external dependencies).
 * Uses SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_ANON_KEY) from environment variables.
 */

function getSupabaseConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !key) return null;
  return { url, key };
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
  saveWebsiteLeadToSupabase,
  listWebsiteLeadsFromSupabase
};
