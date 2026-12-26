const crypto = require('node:crypto');
const {
  verifyPassword,
  hashPassword,
  signToken,
  encryptSecret,
  decryptSecret,
  maskSecret,
  normalizePhone,
  verifyMetaSignature
} = require('../utils/crypto');
const { SESSION_COOKIE, resolveAuthenticatedUser, canAccessManagerEntity } = require('../middleware/auth');
const { nowLocalIso, ingestInboundLead, mergeLeadIntoClient, convertLeadToDeal } = require('../services/leadIngestion');
const { saveWebsiteLeadToSupabase, listWebsiteLeadsFromSupabase, getSupabaseConfig, sbDelete } = require('../services/supabase');
const { sendTelegramLeadNotification } = require('../services/telegram');

const SECRET_KEYS = ['access_token', 'app_secret', 'bot_token', 'api_key'];

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

function readRawBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function readJsonBody(req) {
  const raw = await readRawBody(req);
  if (!raw.trim()) return { raw, body: {} };
  try {
    return { raw, body: JSON.parse(raw) };
  } catch {
    throw new Error('INVALID_JSON');
  }
}

function buildSessionCookie(token, maxAgeSec = 60 * 60 * 24 * 7) {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}`;
}

function getIntegrationRow(db, provider) {
  return db.prepare('SELECT * FROM integrations WHERE provider = ?').get(provider);
}

function sanitizeIntegrationConfig(providerRow) {
  let raw = {};
  try {
    raw = JSON.parse(providerRow.config_json || '{}');
  } catch {
    raw = {};
  }
  const clean = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k.endsWith('_enc')) {
      const baseKey = k.slice(0, -4);
      const decrypted = decryptSecret(v);
      clean[baseKey] = decrypted ? maskSecret(decrypted) : '';
      clean[`has_${baseKey}`] = Boolean(decrypted);
    } else {
      clean[k] = v;
    }
  }
  return {
    id: providerRow.id,
    provider: providerRow.provider,
    name: providerRow.name,
    is_enabled: Boolean(providerRow.is_enabled),
    config: clean,
    webhook_path: providerRow.webhook_path,
    last_event_at: providerRow.last_event_at,
    updated_at: providerRow.updated_at
  };
}

function createApiHandler(db) {
  return async function handleApi(req, res, urlObj) {
    const pathname = urlObj.pathname;
    const method = req.method.toUpperCase();

    try {
      // --- PUBLIC & WEBHOOK ROUTES ---
      if (pathname === '/api/health' && method === 'GET') {
        return sendJson(res, 200, { status: 'ok', service: 'DAS AVTO.KZ CRM', time: nowLocalIso() });
      }

      if (pathname === '/api/public/website-lead' && method === 'POST') {
        const integration = getIntegrationRow(db, 'website');
        if (integration && !integration.is_enabled) {
          return sendJson(res, 503, { error: 'Интеграция формы сайта временно отключена администратором' });
        }
        const clientIp = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').toString().split(',')[0].trim();
        if (!globalThis.__leadRateLimit) globalThis.__leadRateLimit = new Map();
        const nowMs = Date.now();
        const windowMs = 10 * 60 * 1000;
        const recent = (globalThis.__leadRateLimit.get(clientIp) || []).filter((ts) => nowMs - ts < windowMs);
        if (recent.length >= 5) {
          return sendJson(res, 429, { error: 'Слишком много заявок с вашего адреса. Попробуйте позже.' });
        }
        recent.push(nowMs);
        globalThis.__leadRateLimit.set(clientIp, recent);

        const { body } = await readJsonBody(req);
        if (body.website_url && String(body.website_url).trim() !== '') {
          return sendJson(res, 200, { ok: true, message: 'Заявка принята.' });
        }
        if (!body.contact_name && !body.name) {
          return sendJson(res, 400, { error: 'Укажите имя клиента' });
        }
        const phoneDigits = normalizePhone(body.phone || '');
        if (!body.phone || phoneDigits.length < 10) {
          return sendJson(res, 400, { error: 'Укажите корректный номер телефона (не менее 10 цифр)' });
        }
        const hasConsent = body.consent === true || body.consent === 'true' || body.consent === 'on' || body.consent === 1 || body.consent === '1';
        if (!hasConsent) {
          return sendJson(res, 400, { error: 'Необходимо согласие на обработку персональных данных' });
        }

        let cfg = {};
        try {
          cfg = JSON.parse(integration?.config_json || '{}');
        } catch {
          cfg = {};
        }

        const result = ingestInboundLead(db, {
          channel: 'Сайт',
          contact_name: body.contact_name || body.name,
          phone: body.phone,
          whatsapp: body.whatsapp || body.phone,
          car_interest: body.car_interest || '',
          body_type: body.body_type || 'Седан',
          car_condition: body.car_condition || 'Любой',
          down_payment_type: body.down_payment_type || 'Без ПВ',
          credit_history_note: body.credit_history_note || '',
          message: body.message || 'Заявка с формы сайта DAS AVTO.KZ'
        }, {
          autoAssign: Boolean(cfg.auto_assign_round_robin),
          autoCreateClient: true
        });

        db.prepare('UPDATE integrations SET last_event_at = ? WHERE provider = ?').run(nowLocalIso(), 'website');

        let supabaseSaved = false;
        let supabaseId = null;
        try {
          const sbRes = await saveWebsiteLeadToSupabase(body);
          supabaseSaved = sbRes.saved;
          supabaseId = sbRes.row?.id || null;
          if (supabaseId) {
            db.prepare('UPDATE leads SET external_id = ? WHERE id = ?').run(`sb_${supabaseId}`, result.lead.id);
          }
        } catch (sbErr) {
          console.error('Supabase sync error:', sbErr.message);
        }

        let telegramSent = false;
        try {
          const tgRes = await sendTelegramLeadNotification({ ...body, channel: 'Сайт' }, {
            lead_id: result.lead.id,
            is_duplicate: Boolean(result.lead.is_duplicate)
          });
          telegramSent = tgRes.sent;
        } catch (tgErr) {
          console.error('Telegram notification error:', tgErr.message);
        }

        return sendJson(res, 201, {
          ok: true,
          lead_id: result.lead.id,
          supabase_saved: supabaseSaved,
          supabase_id: supabaseId,
          telegram_sent: telegramSent,
          is_duplicate: Boolean(result.lead.is_duplicate),
          message: result.lead.is_duplicate
            ? 'Заявка принята и привязана к проверке дубликата в CRM'
            : 'Заявка успешно отправлена в отдел продаж DAS AVTO.KZ'
        });
      }

      if ((pathname === '/api/webhooks/whatsapp' || pathname === '/api/webhooks/instagram') && method === 'GET') {
        const provider = pathname.endsWith('whatsapp') ? 'whatsapp' : 'instagram';
        const integration = getIntegrationRow(db, provider);
        const cfg = JSON.parse(integration?.config_json || '{}');
        const mode = urlObj.searchParams.get('hub.mode');
        const token = urlObj.searchParams.get('hub.verify_token');
        const challenge = urlObj.searchParams.get('hub.challenge');
        if (mode === 'subscribe' && token && token === cfg.verify_token) {
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end(challenge || '');
        }
        return sendJson(res, 403, { error: 'Webhook verification failed' });
      }

      if (pathname === '/api/webhooks/whatsapp' && method === 'POST') {
        const integration = getIntegrationRow(db, 'whatsapp');
        if (!integration || !integration.is_enabled) {
          return sendJson(res, 503, { error: 'WhatsApp интеграция отключена' });
        }
        const { raw, body } = await readJsonBody(req);
        const cfg = JSON.parse(integration.config_json || '{}');
        const appSecret = decryptSecret(cfg.app_secret_enc || '');
        if (!appSecret && process.env.NODE_ENV === 'production') {
          return sendJson(res, 401, { error: 'Meta App Secret не настроен' });
        }
        if (appSecret && !verifyMetaSignature(raw, req.headers['x-hub-signature-256'], appSecret)) {
          return sendJson(res, 401, { error: 'Invalid Meta signature' });
        }

        const extracted = extractWhatsAppLead(body);
        const result = ingestInboundLead(db, extracted, { autoAssign: true, autoCreateClient: true });
        db.prepare('UPDATE integrations SET last_event_at = ? WHERE provider = ?').run(nowLocalIso(), 'whatsapp');
        return sendJson(res, 200, { ok: true, lead_id: result.lead.id, is_duplicate: Boolean(result.lead.is_duplicate) });
      }

      if (pathname === '/api/webhooks/instagram' && method === 'POST') {
        const integration = getIntegrationRow(db, 'instagram');
        if (!integration || !integration.is_enabled) {
          return sendJson(res, 503, { error: 'Instagram интеграция отключена' });
        }
        const { raw, body } = await readJsonBody(req);
        const cfg = JSON.parse(integration.config_json || '{}');
        const appSecret = decryptSecret(cfg.app_secret_enc || '');
        if (!appSecret && process.env.NODE_ENV === 'production') {
          return sendJson(res, 401, { error: 'Meta App Secret не настроен' });
        }
        if (appSecret && !verifyMetaSignature(raw, req.headers['x-hub-signature-256'], appSecret)) {
          return sendJson(res, 401, { error: 'Invalid Meta signature' });
        }

        const extracted = extractInstagramLead(body);
        const result = ingestInboundLead(db, extracted, { autoAssign: true, autoCreateClient: true });
        db.prepare('UPDATE integrations SET last_event_at = ? WHERE provider = ?').run(nowLocalIso(), 'instagram');
        return sendJson(res, 200, { ok: true, lead_id: result.lead.id, is_duplicate: Boolean(result.lead.is_duplicate) });
      }

      if (pathname === '/api/webhooks/telegram' && method === 'POST') {
        const integration = getIntegrationRow(db, 'telegram');
        if (!integration || !integration.is_enabled) {
          return sendJson(res, 503, { error: 'Telegram интеграция отключена' });
        }
        const cfg = JSON.parse(integration.config_json || '{}');
        const expectedSecret = cfg.secret_token || '';
        const providedSecret = req.headers['x-telegram-bot-api-secret-token'] || '';
        if (!expectedSecret && process.env.NODE_ENV === 'production') {
          return sendJson(res, 401, { error: 'Telegram Secret Token не настроен' });
        }
        if (expectedSecret && providedSecret !== expectedSecret) {
          return sendJson(res, 401, { error: 'Invalid Telegram secret token' });
        }
        const { body } = await readJsonBody(req);
        const extracted = extractTelegramLead(body);
        const result = ingestInboundLead(db, extracted, { autoAssign: true, autoCreateClient: true });
        db.prepare('UPDATE integrations SET last_event_at = ? WHERE provider = ?').run(nowLocalIso(), 'telegram');
        return sendJson(res, 200, { ok: true, lead_id: result.lead.id, is_duplicate: Boolean(result.lead.is_duplicate) });
      }

      // --- AUTH ROUTES ---
      if (pathname === '/api/auth/login' && method === 'POST') {
        const { body } = await readJsonBody(req);
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        if (!email || !password) {
          return sendJson(res, 400, { error: 'Введите email и пароль' });
        }
        const emp = db.prepare('SELECT * FROM employees WHERE LOWER(email) = ?').get(email);
        if (!emp || !emp.is_active || !verifyPassword(password, emp.password_hash)) {
          return sendJson(res, 401, { error: 'Неверный email, пароль или учётная запись отключена' });
        }

        const token = signToken({ userId: emp.id, role: emp.role });
        const safeUser = {
          id: emp.id,
          name: emp.name,
          email: emp.email,
          phone: emp.phone,
          role: emp.role,
          can_view_unassigned: emp.can_view_unassigned,
          can_merge_duplicates: emp.can_merge_duplicates,
          can_export: emp.can_export
        };
        return sendJson(res, 200, { user: safeUser, token }, { 'Set-Cookie': buildSessionCookie(token) });
      }

      if (pathname === '/api/auth/logout' && method === 'POST') {
        return sendJson(res, 200, { ok: true }, { 'Set-Cookie': buildSessionCookie('', 0) });
      }

      // --- AUTHENTICATED ROUTES ---
      const user = await resolveAuthenticatedUser(req, db);
      if (!user) {
        return sendJson(res, 401, { error: 'Требуется авторизация' });
      }

      if (pathname === '/api/auth/me' && method === 'GET') {
        return sendJson(res, 200, { user });
      }

      // --- DASHBOARD ---
      if (pathname === '/api/dashboard' && method === 'GET') {
        await syncSupabaseWebsiteLeads(db);
        return sendJson(res, 200, buildDashboardData(db, user));
      }

      // --- LEADS ---
      if (pathname === '/api/leads' && method === 'GET') {
        await syncSupabaseWebsiteLeads(db);
        return sendJson(res, 200, { leads: listLeads(db, user, urlObj.searchParams) });
      }

      if (pathname === '/api/leads' && method === 'POST') {
        const { body } = await readJsonBody(req);
        if (!body.contact_name) return sendJson(res, 400, { error: 'Укажите имя контакта' });
        const assignedId = user.role === 'manager' ? user.id : (body.assigned_manager_id ? Number(body.assigned_manager_id) : null);
        const result = ingestInboundLead(db, {
          ...body,
          assigned_manager_id: assignedId
        }, {
          autoCreateClient: body.auto_create_client !== false
        });
        return sendJson(res, 201, result);
      }

      if (pathname === '/api/leads/bulk-delete' && method === 'POST') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может массово удалять заявки' });
        }
        const { body } = await readJsonBody(req);
        const leadIds = Array.isArray(body.lead_ids) ? body.lead_ids.map(Number).filter(Boolean) : [];
        if (leadIds.length === 0) return sendJson(res, 400, { error: 'Не выбраны заявки' });
        const now = nowLocalIso();
        const getLead = db.prepare('SELECT id, contact_name, external_id FROM leads WHERE id = ?');
        const updLead = db.prepare('UPDATE leads SET deleted_at = ?, deleted_by_id = ?, updated_at = ? WHERE id = ?');
        const insAudit = db.prepare('INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)');
        const hasSb = Boolean(getSupabaseConfig());

        let deletedCount = 0;
        for (const lid of leadIds) {
          const row = getLead.get(lid);
          if (!row) continue;
          updLead.run(now, user.id, now, lid);
          if (hasSb && row.external_id && String(row.external_id).startsWith('sb_')) {
            const sbId = String(row.external_id).slice(3);
            try {
              await sbDelete('website_leads', `id=eq.${encodeURIComponent(sbId)}`);
            } catch (sbErr) {
              console.error('Supabase bulk lead delete error:', sbErr.message);
            }
          }
          insAudit.run(user.id, 'soft_delete', 'lead', lid, `Заявка #${lid} (${row.contact_name}) массово удалена`, now);
          deletedCount += 1;
        }
        return sendJson(res, 200, { ok: true, count: deletedCount });
      }

      if (pathname === '/api/leads/bulk-assign' && method === 'POST') {
        if (user.role !== 'admin' && user.role !== 'head') {
          return sendJson(res, 403, { error: 'Недостаточно прав для массового назначения заявок' });
        }
        const { body } = await readJsonBody(req);
        const leadIds = Array.isArray(body.lead_ids) ? body.lead_ids.map(Number).filter(Boolean) : [];
        if (leadIds.length === 0) return sendJson(res, 400, { error: 'Не выбраны заявки' });
        const targetManagerId = body.assigned_manager_id ? Number(body.assigned_manager_id) : null;
        const targetHeadId = body.assigned_head_id ? Number(body.assigned_head_id) : (user.role === 'head' ? user.id : null);
        const now = nowLocalIso();

        const getLead = db.prepare('SELECT id, assigned_manager_id FROM leads WHERE id = ?');
        const updLead = db.prepare('UPDATE leads SET assigned_manager_id = ?, assigned_head_id = COALESCE(?, assigned_head_id), assigned_at = ?, updated_at = ? WHERE id = ?');
        const insHist = db.prepare('INSERT INTO lead_assignment_history (lead_id, from_manager_id, to_manager_id, assigned_head_id, assigned_by_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');

        for (const lid of leadIds) {
          const row = getLead.get(lid);
          if (!row) continue;
          updLead.run(targetManagerId, targetHeadId, now, now, lid);
          insHist.run(lid, row.assigned_manager_id, targetManagerId, targetHeadId, user.id, 'Массовое назначение', now);
        }
        return sendJson(res, 200, { ok: true, count: leadIds.length });
      }

      const leadHistoryMatch = pathname.match(/^\/api\/leads\/(\d+)\/history$/);
      if (leadHistoryMatch && method === 'GET') {
        const leadId = Number(leadHistoryMatch[1]);
        const rows = db.prepare(`
          SELECT h.*,
            fm.name AS from_manager_name,
            tm.name AS to_manager_name,
            ab.name AS assigned_by_name,
            ah.name AS assigned_head_name
          FROM lead_assignment_history h
          LEFT JOIN employees fm ON fm.id = h.from_manager_id
          LEFT JOIN employees tm ON tm.id = h.to_manager_id
          LEFT JOIN employees ab ON ab.id = h.assigned_by_id
          LEFT JOIN employees ah ON ah.id = h.assigned_head_id
          WHERE h.lead_id = ?
          ORDER BY h.created_at DESC, h.id DESC
        `).all(leadId);
        return sendJson(res, 200, { history: rows });
      }

      const leadMatch = pathname.match(/^\/api\/leads\/(\d+)$/);
      if (leadMatch && method === 'PATCH') {
        const leadId = Number(leadMatch[1]);
        const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
        if (!lead) return sendJson(res, 404, { error: 'Заявка не найдена' });
        if (!canAccessManagerEntity(user, lead.assigned_manager_id, true)) {
          return sendJson(res, 403, { error: 'Недостаточно прав для изменения этой заявки' });
        }

        const { body } = await readJsonBody(req);
        const nextStatus = body.status || lead.status;
        const nextManager = body.assigned_manager_id !== undefined
          ? (body.assigned_manager_id ? Number(body.assigned_manager_id) : null)
          : lead.assigned_manager_id;
        const nextHead = body.assigned_head_id !== undefined
          ? (body.assigned_head_id ? Number(body.assigned_head_id) : null)
          : lead.assigned_head_id;
        const nextCar = body.car_interest !== undefined ? String(body.car_interest) : lead.car_interest;

        // If a manager takes an unassigned lead, assign it to them
        const resolvedManager = ((user.role === 'manager' || user.role === 'employee') && !lead.assigned_manager_id && nextManager === null && nextStatus !== 'new')
          ? user.id
          : nextManager;

        const now = nowLocalIso();
        const managerChanged = resolvedManager !== lead.assigned_manager_id;
        const nextAssignedAt = managerChanged ? now : lead.assigned_at;
        const nextAcceptedBy = (nextStatus !== 'new' && !lead.accepted_by_id) ? user.id : lead.accepted_by_id;

        db.prepare(`
          UPDATE leads
          SET status = ?, assigned_manager_id = ?, assigned_head_id = ?, accepted_by_id = ?, assigned_at = ?, car_interest = ?, updated_at = ?
          WHERE id = ?
        `).run(nextStatus, resolvedManager, nextHead, nextAcceptedBy, nextAssignedAt, nextCar, now, leadId);

        if (managerChanged) {
          db.prepare(`
            INSERT INTO lead_assignment_history (lead_id, from_manager_id, to_manager_id, assigned_head_id, assigned_by_id, note, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(leadId, lead.assigned_manager_id, resolvedManager, nextHead, user.id, String(body.assignment_note || 'Переназначение ответственного'), now);
        }

        return sendJson(res, 200, { lead: db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId) });
      }

      if (leadMatch && method === 'DELETE') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может удалять заявки' });
        }
        const leadId = Number(leadMatch[1]);
        const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
        if (!lead) return sendJson(res, 404, { error: 'Заявка не найдена' });
        const now = nowLocalIso();
        db.prepare('UPDATE leads SET deleted_at = ?, deleted_by_id = ?, updated_at = ? WHERE id = ?').run(now, user.id, now, leadId);
        if (lead.external_id && String(lead.external_id).startsWith('sb_') && getSupabaseConfig()) {
          const sbId = String(lead.external_id).slice(3);
          try {
            await sbDelete('website_leads', `id=eq.${encodeURIComponent(sbId)}`);
          } catch (sbErr) {
            console.error('Supabase lead delete error:', sbErr.message);
          }
        }
        db.prepare('INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(user.id, 'soft_delete', 'lead', leadId, `Заявка #${leadId} (${lead.contact_name}) перемещена в корзину`, now);
        return sendJson(res, 200, { ok: true });
      }

      const leadRestoreMatch = pathname.match(/^\/api\/leads\/(\d+)\/restore$/);
      if (leadRestoreMatch && method === 'POST') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может восстанавливать заявки' });
        }
        const leadId = Number(leadRestoreMatch[1]);
        const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
        if (!lead) return sendJson(res, 404, { error: 'Заявка не найдена' });
        const now = nowLocalIso();
        db.prepare('UPDATE leads SET deleted_at = NULL, deleted_by_id = NULL, updated_at = ? WHERE id = ?').run(now, leadId);
        db.prepare('INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(user.id, 'restore', 'lead', leadId, `Заявка #${leadId} (${lead.contact_name}) восстановлена из корзины`, now);
        return sendJson(res, 200, { ok: true });
      }

      const leadMergeMatch = pathname.match(/^\/api\/leads\/(\d+)\/merge$/);
      if (leadMergeMatch && method === 'POST') {
        const leadId = Number(leadMergeMatch[1]);
        const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
        if (!lead) return sendJson(res, 404, { error: 'Заявка не найдена' });
        if (user.role === 'manager' && !user.can_merge_duplicates) {
          return sendJson(res, 403, { error: 'Менеджеру запрещено объединение дубликатов' });
        }
        if (!canAccessManagerEntity(user, lead.assigned_manager_id, true)) {
          return sendJson(res, 403, { error: 'Нет доступа к заявке' });
        }
        const { body } = await readJsonBody(req);
        const result = mergeLeadIntoClient(db, {
          leadId,
          targetClientId: body.target_client_id ? Number(body.target_client_id) : lead.duplicate_of_client_id,
          userId: user.id
        });
        return sendJson(res, 200, result);
      }

      const leadConvertMatch = pathname.match(/^\/api\/leads\/(\d+)\/convert$/);
      if (leadConvertMatch && method === 'POST') {
        const leadId = Number(leadConvertMatch[1]);
        const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
        if (!lead) return sendJson(res, 404, { error: 'Заявка не найдена' });
        if (!canAccessManagerEntity(user, lead.assigned_manager_id, true)) {
          return sendJson(res, 403, { error: 'Нет доступа к заявке' });
        }
        const { body } = await readJsonBody(req);
        const result = convertLeadToDeal(db, { leadId, userId: user.id, dealInput: body });
        return sendJson(res, 201, result);
      }

      // --- CLIENTS ---
      if (pathname === '/api/clients' && method === 'GET') {
        return sendJson(res, 200, { clients: listClients(db, user, urlObj.searchParams) });
      }

      if (pathname === '/api/clients' && method === 'POST') {
        const { body } = await readJsonBody(req);
        if (!body.full_name) return sendJson(res, 400, { error: 'Укажите ФИО клиента' });
        const now = nowLocalIso();
        const phone = String(body.phone || '').trim();
        const assignedManager = user.role === 'manager' ? user.id : (body.assigned_manager_id ? Number(body.assigned_manager_id) : user.id);
        const resInsert = db.prepare(`
          INSERT INTO clients (
            full_name, phone, phone_normalized, whatsapp, instagram_handle, telegram_username,
            city, preferred_car, body_type, car_condition, down_payment_ready, credit_history,
            assigned_manager_id, source_channel, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          String(body.full_name).trim(),
          phone,
          normalizePhone(phone),
          String(body.whatsapp || phone).trim(),
          String(body.instagram_handle || '').replace(/^@+/, '').trim(),
          String(body.telegram_username || '').replace(/^@+/, '').trim(),
          String(body.city || 'Астана').trim(),
          String(body.preferred_car || '').trim(),
          String(body.body_type || 'Седан').trim(),
          String(body.car_condition || 'С пробегом').trim(),
          String(body.down_payment_ready || 'Без ПВ').trim(),
          String(body.credit_history || 'Не указана').trim(),
          assignedManager,
          String(body.source_channel || 'Телефон').trim(),
          String(body.notes || '').trim(),
          now,
          now
        );
        const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(resInsert.lastInsertRowid);
        return sendJson(res, 201, { client });
      }

      const clientMatch = pathname.match(/^\/api\/clients\/(\d+)$/);
      if (clientMatch && method === 'GET') {
        const clientId = Number(clientMatch[1]);
        const client = db.prepare(`
          SELECT c.*, e.name AS manager_name
          FROM clients c
          LEFT JOIN employees e ON e.id = c.assigned_manager_id
          WHERE c.id = ?
        `).get(clientId);
        if (!client) return sendJson(res, 404, { error: 'Клиент не найден' });
        if (!canAccessManagerEntity(user, client.assigned_manager_id, false)) {
          return sendJson(res, 403, { error: 'Нет доступа к карточке этого клиента' });
        }

        const communications = db.prepare(`
          SELECT cm.*, e.name AS author_name
          FROM communications cm
          LEFT JOIN employees e ON e.id = cm.author_id
          WHERE cm.client_id = ?
          ORDER BY cm.created_at DESC, cm.id DESC
        `).all(clientId);

        const deals = db.prepare(`
          SELECT d.*, e.name AS manager_name
          FROM deals d
          LEFT JOIN employees e ON e.id = d.assigned_manager_id
          WHERE d.client_id = ?
          ORDER BY d.created_at DESC
        `).all(clientId);

        const tasks = db.prepare(`
          SELECT t.*, e.name AS manager_name
          FROM tasks t
          LEFT JOIN employees e ON e.id = t.assigned_manager_id
          WHERE t.client_id = ?
          ORDER BY t.status ASC, t.due_at ASC
        `).all(clientId);

        const leads = db.prepare(`
          SELECT * FROM leads WHERE client_id = ? OR duplicate_of_client_id = ? ORDER BY created_at DESC
        `).all(clientId, clientId);

        return sendJson(res, 200, { client, communications, deals, tasks, leads });
      }

      if (clientMatch && method === 'PATCH') {
        const clientId = Number(clientMatch[1]);
        const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
        if (!client) return sendJson(res, 404, { error: 'Клиент не найден' });
        if (!canAccessManagerEntity(user, client.assigned_manager_id, false)) {
          return sendJson(res, 403, { error: 'Нет доступа к редактированию этого клиента' });
        }
        const { body } = await readJsonBody(req);
        const phone = body.phone !== undefined ? String(body.phone).trim() : client.phone;
        const assignedManager = (user.role !== 'manager' && body.assigned_manager_id !== undefined)
          ? (body.assigned_manager_id ? Number(body.assigned_manager_id) : null)
          : client.assigned_manager_id;

        db.prepare(`
          UPDATE clients
          SET full_name = ?, phone = ?, phone_normalized = ?, whatsapp = ?, instagram_handle = ?, telegram_username = ?,
              preferred_car = ?, body_type = ?, car_condition = ?, down_payment_ready = ?, credit_history = ?,
              assigned_manager_id = ?, notes = ?, updated_at = ?
          WHERE id = ?
        `).run(
          body.full_name !== undefined ? String(body.full_name).trim() : client.full_name,
          phone,
          normalizePhone(phone),
          body.whatsapp !== undefined ? String(body.whatsapp).trim() : client.whatsapp,
          body.instagram_handle !== undefined ? String(body.instagram_handle).replace(/^@+/, '').trim() : client.instagram_handle,
          body.telegram_username !== undefined ? String(body.telegram_username).replace(/^@+/, '').trim() : client.telegram_username,
          body.preferred_car !== undefined ? String(body.preferred_car).trim() : client.preferred_car,
          body.body_type !== undefined ? String(body.body_type).trim() : client.body_type,
          body.car_condition !== undefined ? String(body.car_condition).trim() : client.car_condition,
          body.down_payment_ready !== undefined ? String(body.down_payment_ready).trim() : client.down_payment_ready,
          body.credit_history !== undefined ? String(body.credit_history).trim() : client.credit_history,
          assignedManager,
          body.notes !== undefined ? String(body.notes) : client.notes,
          nowLocalIso(),
          clientId
        );
        return sendJson(res, 200, { client: db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId) });
      }

      const clientCommMatch = pathname.match(/^\/api\/clients\/(\d+)\/communications$/);
      if (clientCommMatch && method === 'POST') {
        const clientId = Number(clientCommMatch[1]);
        const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
        if (!client) return sendJson(res, 404, { error: 'Клиент не найден' });
        if (!canAccessManagerEntity(user, client.assigned_manager_id, false)) {
          return sendJson(res, 403, { error: 'Нет доступа к клиенту' });
        }
        const { body } = await readJsonBody(req);
        if (!body.content || !String(body.content).trim()) {
          return sendJson(res, 400, { error: 'Текст сообщения не может быть пустым' });
        }
        const now = nowLocalIso();
        const resComm = db.prepare(`
          INSERT INTO communications (client_id, lead_id, deal_id, channel, direction, content, author_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          clientId,
          body.lead_id ? Number(body.lead_id) : null,
          body.deal_id ? Number(body.deal_id) : null,
          String(body.channel || 'Телефон'),
          ['inbound', 'outbound', 'system'].includes(body.direction) ? body.direction : 'outbound',
          String(body.content).trim(),
          user.id,
          now
        );
        db.prepare('UPDATE clients SET updated_at = ? WHERE id = ?').run(now, clientId);
        const entry = db.prepare(`
          SELECT cm.*, e.name AS author_name
          FROM communications cm LEFT JOIN employees e ON e.id = cm.author_id
          WHERE cm.id = ?
        `).get(resComm.lastInsertRowid);
        return sendJson(res, 201, { communication: entry });
      }

      // --- DEALS ---
      if (pathname === '/api/deals' && method === 'GET') {
        return sendJson(res, 200, { deals: listDeals(db, user, urlObj.searchParams) });
      }

      if (pathname === '/api/deals' && method === 'POST') {
        const { body } = await readJsonBody(req);
        if (!body.client_id) return sendJson(res, 400, { error: 'Выберите клиента' });
        const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(body.client_id));
        if (!client) return sendJson(res, 404, { error: 'Клиент не найден' });
        if (!canAccessManagerEntity(user, client.assigned_manager_id, false)) {
          return sendJson(res, 403, { error: 'Нет доступа к клиенту' });
        }

        const now = nowLocalIso();
        const stage = body.stage || 'new_lead';
        const outcome = stage === 'won' ? 'won' : stage === 'lost' ? 'lost' : 'open';
        const closedAt = outcome === 'open' ? null : now;
        const assignedManagerId = user.role === 'manager' ? user.id : Number(body.assigned_manager_id || client.assigned_manager_id || user.id);

        const carBrand = String(body.car_brand || '').trim();
        const carModel = String(body.car_model || '').trim();
        const title = String(body.title || `${carBrand} ${carModel}`.trim() + ` — ${client.full_name}`).trim();

        const resDeal = db.prepare(`
          INSERT INTO deals (
            title, client_id, lead_id, car_brand, car_model, car_year, car_condition, body_type,
            price_kzt, down_payment_kzt, no_down_payment, credit_history_type,
            stage, outcome, loss_reason, assigned_manager_id, created_at, updated_at, closed_at
          ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          title,
          client.id,
          carBrand,
          carModel,
          body.car_year ? Number(body.car_year) : null,
          String(body.car_condition || 'С пробегом'),
          String(body.body_type || 'Седан'),
          Number(body.price_kzt || 0),
          Number(body.down_payment_kzt || 0),
          body.no_down_payment ? 1 : 0,
          String(body.credit_history_type || 'Любая КИ'),
          stage,
          outcome,
          String(body.loss_reason || ''),
          assignedManagerId,
          now,
          now,
          closedAt
        );
        return sendJson(res, 201, { deal: db.prepare('SELECT * FROM deals WHERE id = ?').get(resDeal.lastInsertRowid) });
      }

      const dealMatch = pathname.match(/^\/api\/deals\/(\d+)$/);
      if (dealMatch && method === 'PATCH') {
        const dealId = Number(dealMatch[1]);
        const deal = db.prepare('SELECT * FROM deals WHERE id = ?').get(dealId);
        if (!deal) return sendJson(res, 404, { error: 'Сделка не найдена' });
        if (!canAccessManagerEntity(user, deal.assigned_manager_id, false)) {
          return sendJson(res, 403, { error: 'Нет доступа к редактированию этой сделки' });
        }
        const { body } = await readJsonBody(req);
        const now = nowLocalIso();
        const nextStage = body.stage || deal.stage;
        const nextOutcome = nextStage === 'won' ? 'won' : nextStage === 'lost' ? 'lost' : 'open';
        const nextClosedAt = nextOutcome === 'open' ? null : (deal.closed_at || now);
        const nextManager = (user.role !== 'manager' && body.assigned_manager_id !== undefined)
          ? Number(body.assigned_manager_id)
          : deal.assigned_manager_id;

        db.prepare(`
          UPDATE deals
          SET title = ?, car_brand = ?, car_model = ?, car_year = ?, car_condition = ?, body_type = ?,
              price_kzt = ?, down_payment_kzt = ?, no_down_payment = ?, credit_history_type = ?,
              stage = ?, outcome = ?, loss_reason = ?, assigned_manager_id = ?, updated_at = ?, closed_at = ?
          WHERE id = ?
        `).run(
          body.title !== undefined ? String(body.title) : deal.title,
          body.car_brand !== undefined ? String(body.car_brand) : deal.car_brand,
          body.car_model !== undefined ? String(body.car_model) : deal.car_model,
          body.car_year !== undefined ? (body.car_year ? Number(body.car_year) : null) : deal.car_year,
          body.car_condition !== undefined ? String(body.car_condition) : deal.car_condition,
          body.body_type !== undefined ? String(body.body_type) : deal.body_type,
          body.price_kzt !== undefined ? Number(body.price_kzt) : deal.price_kzt,
          body.down_payment_kzt !== undefined ? Number(body.down_payment_kzt) : deal.down_payment_kzt,
          body.no_down_payment !== undefined ? (body.no_down_payment ? 1 : 0) : deal.no_down_payment,
          body.credit_history_type !== undefined ? String(body.credit_history_type) : deal.credit_history_type,
          nextStage,
          nextOutcome,
          body.loss_reason !== undefined ? String(body.loss_reason) : (nextOutcome === 'open' ? '' : deal.loss_reason),
          nextManager,
          now,
          nextClosedAt,
          dealId
        );

        if (nextStage !== deal.stage) {
          db.prepare(`
            INSERT INTO communications (client_id, lead_id, deal_id, channel, direction, content, author_id, created_at)
            VALUES (?, ?, ?, 'CRM', 'system', ?, ?, ?)
          `).run(deal.client_id, deal.lead_id, dealId, `Этап сделки «${deal.title}» изменён на «${nextStage}».`, user.id, now);
        }

        return sendJson(res, 200, { deal: db.prepare('SELECT * FROM deals WHERE id = ?').get(dealId) });
      }

      // --- TASKS ---
      if (pathname === '/api/tasks' && method === 'GET') {
        return sendJson(res, 200, { tasks: listTasks(db, user, urlObj.searchParams) });
      }

      if (pathname === '/api/tasks' && method === 'POST') {
        const { body } = await readJsonBody(req);
        if (!body.title || !body.due_at) {
          return sendJson(res, 400, { error: 'Укажите название задачи и дату/время' });
        }
        const assignedId = user.role === 'manager' ? user.id : Number(body.assigned_manager_id || user.id);
        const now = nowLocalIso();
        const resTask = db.prepare(`
          INSERT INTO tasks (
            title, task_type, description, due_at, status, priority,
            client_id, deal_id, assigned_manager_id, created_by_id, completed_at, created_at
          ) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, NULL, ?)
        `).run(
          String(body.title).trim(),
          String(body.task_type || 'Звонок'),
          String(body.description || '').trim(),
          String(body.due_at).trim(),
          body.priority === 'high' ? 'high' : 'normal',
          body.client_id ? Number(body.client_id) : null,
          body.deal_id ? Number(body.deal_id) : null,
          assignedId,
          user.id,
          now
        );
        return sendJson(res, 201, { task: db.prepare('SELECT * FROM tasks WHERE id = ?').get(resTask.lastInsertRowid) });
      }

      const taskMatch = pathname.match(/^\/api\/tasks\/(\d+)$/);
      if (taskMatch && method === 'PATCH') {
        const taskId = Number(taskMatch[1]);
        const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
        if (!task) return sendJson(res, 404, { error: 'Задача не найдена' });
        if (!canAccessManagerEntity(user, task.assigned_manager_id, false)) {
          return sendJson(res, 403, { error: 'Нет доступа к этой задаче' });
        }
        const { body } = await readJsonBody(req);
        const nextStatus = body.status || task.status;
        const completedAt = nextStatus === 'completed' ? (task.completed_at || nowLocalIso()) : null;

        db.prepare(`
          UPDATE tasks
          SET title = ?, task_type = ?, description = ?, due_at = ?, status = ?, priority = ?, completed_at = ?
          WHERE id = ?
        `).run(
          body.title !== undefined ? String(body.title).trim() : task.title,
          body.task_type !== undefined ? String(body.task_type) : task.task_type,
          body.description !== undefined ? String(body.description) : task.description,
          body.due_at !== undefined ? String(body.due_at) : task.due_at,
          nextStatus,
          body.priority !== undefined ? String(body.priority) : task.priority,
          completedAt,
          taskId
        );
        return sendJson(res, 200, { task: db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) });
      }

      if (taskMatch && method === 'DELETE') {
        const taskId = Number(taskMatch[1]);
        const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
        if (!task) return sendJson(res, 404, { error: 'Задача не найдена' });
        if (user.role === 'manager' && task.assigned_manager_id !== user.id && task.created_by_id !== user.id) {
          return sendJson(res, 403, { error: 'Нет прав на удаление задачи' });
        }
        db.prepare('DELETE FROM tasks WHERE id = ?').run(taskId);
        return sendJson(res, 200, { ok: true });
      }

      // --- EMPLOYEES ---
      if (pathname === '/api/employees' && method === 'GET') {
        const rows = db.prepare(`
          SELECT
            e.id, e.uuid, e.name, e.email, e.phone, e.position, e.department, e.supervisor_id,
            s.name AS supervisor_name,
            e.role, e.is_active, e.can_view_unassigned, e.can_merge_duplicates, e.can_export, e.created_at,
            (SELECT COUNT(*) FROM leads l WHERE l.assigned_manager_id = e.id) AS leads_count,
            (SELECT COUNT(*) FROM deals d WHERE d.assigned_manager_id = e.id AND d.outcome = 'won') AS won_deals_count
          FROM employees e
          LEFT JOIN employees s ON s.id = e.supervisor_id
          ORDER BY CASE e.role WHEN 'admin' THEN 1 WHEN 'head' THEN 2 WHEN 'manager' THEN 3 ELSE 4 END, e.name ASC
        `).all();
        return sendJson(res, 200, { employees: rows });
      }

      if (pathname === '/api/employees' && method === 'POST') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может добавлять сотрудников' });
        }
        const { body } = await readJsonBody(req);
        if (!body.name || !body.email || !body.password) {
          return sendJson(res, 400, { error: 'Укажите имя, email и пароль сотрудника' });
        }
        const role = ['admin', 'head', 'manager', 'employee'].includes(body.role) ? body.role : 'manager';
        const email = String(body.email).trim().toLowerCase();
        const existing = db.prepare('SELECT id FROM employees WHERE LOWER(email) = ?').get(email);
        if (existing) return sendJson(res, 409, { error: 'Сотрудник с таким email уже существует' });

        const supervisorId = body.supervisor_id ? Number(body.supervisor_id) : null;
        const resEmp = db.prepare(`
          INSERT INTO employees (uuid, name, email, phone, position, department, supervisor_id, role, password_hash, is_active, can_view_unassigned, can_merge_duplicates, can_export, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
        `).run(
          crypto.randomUUID(),
          String(body.name).trim(),
          email,
          String(body.phone || '').trim(),
          String(body.position || '').trim(),
          String(body.department || '').trim(),
          supervisorId,
          role,
          hashPassword(String(body.password)),
          body.can_view_unassigned !== undefined ? (body.can_view_unassigned ? 1 : 0) : 1,
          body.can_merge_duplicates !== undefined ? (body.can_merge_duplicates ? 1 : 0) : 1,
          body.can_export ? 1 : 0,
          nowLocalIso()
        );
        const created = db.prepare('SELECT id, uuid, name, email, phone, position, department, supervisor_id, role, is_active, can_view_unassigned, can_merge_duplicates, can_export, created_at FROM employees WHERE id = ?').get(resEmp.lastInsertRowid);
        return sendJson(res, 201, { employee: created });
      }

      const empReassignMatch = pathname.match(/^\/api\/employees\/(\d+)\/reassign$/);
      if (empReassignMatch && method === 'POST') {
        if (user.role !== 'admin' && user.role !== 'head') {
          return sendJson(res, 403, { error: 'Недостаточно прав для переназначения' });
        }
        const fromId = Number(empReassignMatch[1]);
        const { body } = await readJsonBody(req);
        const toId = body.to_manager_id ? Number(body.to_manager_id) : null;
        if (!toId) return sendJson(res, 400, { error: 'Укажите нового ответственного сотрудника' });
        const now = nowLocalIso();

        const leadsToMove = db.prepare('SELECT id FROM leads WHERE assigned_manager_id = ?').all(fromId);
        const insHist = db.prepare('INSERT INTO lead_assignment_history (lead_id, from_manager_id, to_manager_id, assigned_by_id, note, created_at) VALUES (?, ?, ?, ?, ?, ?)');
        for (const l of leadsToMove) {
          insHist.run(l.id, fromId, toId, user.id, 'Массовый перенос при смене/деактивации сотрудника', now);
        }
        db.prepare('UPDATE leads SET assigned_manager_id = ?, assigned_at = ?, updated_at = ? WHERE assigned_manager_id = ?').run(toId, now, now, fromId);
        db.prepare('UPDATE clients SET assigned_manager_id = ?, updated_at = ? WHERE assigned_manager_id = ?').run(toId, now, fromId);
        db.prepare('UPDATE deals SET assigned_manager_id = ?, updated_at = ? WHERE assigned_manager_id = ?').run(toId, now, fromId);
        db.prepare("UPDATE tasks SET assigned_manager_id = ? WHERE assigned_manager_id = ? AND status = 'pending'").run(toId, fromId);
        return sendJson(res, 200, { ok: true, moved_leads: leadsToMove.length });
      }

      const empMatch = pathname.match(/^\/api\/employees\/(\d+)$/);
      if (empMatch && method === 'PATCH') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может изменять права и профили сотрудников' });
        }
        const empId = Number(empMatch[1]);
        const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(empId);
        if (!emp) return sendJson(res, 404, { error: 'Сотрудник не найден' });
        const { body } = await readJsonBody(req);

        const nextRole = ['admin', 'head', 'manager', 'employee'].includes(body.role) ? body.role : emp.role;
        const nextHash = body.password ? hashPassword(String(body.password)) : emp.password_hash;
        const nextSupervisor = body.supervisor_id !== undefined
          ? (body.supervisor_id ? Number(body.supervisor_id) : null)
          : emp.supervisor_id;

        db.prepare(`
          UPDATE employees
          SET name = ?, phone = ?, position = ?, department = ?, supervisor_id = ?, role = ?, password_hash = ?, is_active = ?,
              can_view_unassigned = ?, can_merge_duplicates = ?, can_export = ?
          WHERE id = ?
        `).run(
          body.name !== undefined ? String(body.name).trim() : emp.name,
          body.phone !== undefined ? String(body.phone).trim() : emp.phone,
          body.position !== undefined ? String(body.position).trim() : emp.position,
          body.department !== undefined ? String(body.department).trim() : emp.department,
          nextSupervisor,
          nextRole,
          nextHash,
          body.is_active !== undefined ? (body.is_active ? 1 : 0) : emp.is_active,
          body.can_view_unassigned !== undefined ? (body.can_view_unassigned ? 1 : 0) : emp.can_view_unassigned,
          body.can_merge_duplicates !== undefined ? (body.can_merge_duplicates ? 1 : 0) : emp.can_merge_duplicates,
          body.can_export !== undefined ? (body.can_export ? 1 : 0) : emp.can_export,
          empId
        );
        const updated = db.prepare('SELECT id, uuid, name, email, phone, position, department, supervisor_id, role, is_active, can_view_unassigned, can_merge_duplicates, can_export, created_at FROM employees WHERE id = ?').get(empId);
        return sendJson(res, 200, { employee: updated });
      }

      if (empMatch && method === 'DELETE') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может удалять сотрудников' });
        }
        const empId = Number(empMatch[1]);
        if (empId === user.id) {
          return sendJson(res, 400, { error: 'Нельзя удалить свою текущую учётную запись' });
        }
        const emp = db.prepare('SELECT * FROM employees WHERE id = ?').get(empId);
        if (!emp) return sendJson(res, 404, { error: 'Сотрудник не найден' });
        const reassignTo = urlObj.searchParams.get('reassign_to_id');
        if (reassignTo) {
          const toId = Number(reassignTo);
          const now = nowLocalIso();
          db.prepare('UPDATE leads SET assigned_manager_id = ?, assigned_at = ?, updated_at = ? WHERE assigned_manager_id = ?').run(toId, now, now, empId);
          db.prepare('UPDATE clients SET assigned_manager_id = ?, updated_at = ? WHERE assigned_manager_id = ?').run(toId, now, empId);
          db.prepare('UPDATE deals SET assigned_manager_id = ?, updated_at = ? WHERE assigned_manager_id = ?').run(toId, now, empId);
          db.prepare("UPDATE tasks SET assigned_manager_id = ? WHERE assigned_manager_id = ? AND status = 'pending'").run(toId, empId);
        }
        db.prepare('DELETE FROM employees WHERE id = ?').run(empId);
        return sendJson(res, 200, { ok: true });
      }

      if (pathname === '/api/trash' && method === 'GET') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор имеет доступ к корзине' });
        }
        const deletedLeads = db.prepare(`
          SELECT l.id, l.contact_name, l.phone, l.channel, l.car_interest, l.deleted_at,
                 e.name AS deleted_by_name
          FROM leads l
          LEFT JOIN employees e ON e.id = l.deleted_by_id
          WHERE l.deleted_at IS NOT NULL
          ORDER BY l.deleted_at DESC
        `).all();
        const deletedClients = db.prepare(`
          SELECT c.id, c.full_name, c.phone, c.preferred_car, c.deleted_at,
                 e.name AS deleted_by_name,
                 (SELECT COUNT(*) FROM deals d WHERE d.client_id = c.id) AS deals_count,
                 (SELECT COUNT(*) FROM tasks t WHERE t.client_id = c.id) AS tasks_count,
                 (SELECT COUNT(*) FROM communications cm WHERE cm.client_id = c.id) AS comms_count
          FROM clients c
          LEFT JOIN employees e ON e.id = c.deleted_by_id
          WHERE c.deleted_at IS NOT NULL
          ORDER BY c.deleted_at DESC
        `).all();
        return sendJson(res, 200, { leads: deletedLeads, clients: deletedClients });
      }

      const clientRestoreMatch = pathname.match(/^\/api\/clients\/(\d+)\/restore$/);
      if (clientRestoreMatch && method === 'POST') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может восстанавливать клиентов' });
        }
        const clientId = Number(clientRestoreMatch[1]);
        const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
        if (!client) return sendJson(res, 404, { error: 'Клиент не найден' });
        const now = nowLocalIso();
        db.prepare('UPDATE clients SET deleted_at = NULL, deleted_by_id = NULL, updated_at = ? WHERE id = ?').run(now, clientId);
        db.prepare('INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(user.id, 'restore', 'client', clientId, `Клиент #${clientId} (${client.full_name}) восстановлен из корзины`, now);
        return sendJson(res, 200, { ok: true });
      }

      const clientMatchDelete = pathname.match(/^\/api\/clients\/(\d+)$/);
      if (clientMatchDelete && method === 'DELETE') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может удалять клиентов' });
        }
        const clientId = Number(clientMatchDelete[1]);
        const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
        if (!client) return sendJson(res, 404, { error: 'Клиент не найден' });
        const now = nowLocalIso();
        db.prepare('UPDATE clients SET deleted_at = ?, deleted_by_id = ?, updated_at = ? WHERE id = ?').run(now, user.id, now, clientId);
        db.prepare('INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)')
          .run(user.id, 'soft_delete', 'client', clientId, `Клиент #${clientId} (${client.full_name}) перемещён в корзину`, now);
        return sendJson(res, 200, { ok: true });
      }

      // --- ANALYTICS ---
      if (pathname === '/api/analytics' && method === 'GET') {
        return sendJson(res, 200, buildAnalyticsData(db, user));
      }

      // --- INTEGRATIONS ---
      if (pathname === '/api/integrations' && method === 'GET') {
        if (user.role !== 'admin' && user.role !== 'head') {
          return sendJson(res, 403, { error: 'Доступ к настройкам интеграций есть только у Администратора и Руководителя' });
        }
        const rows = db.prepare('SELECT * FROM integrations ORDER BY id ASC').all();
        return sendJson(res, 200, { integrations: rows.map(sanitizeIntegrationConfig) });
      }

      const intMatch = pathname.match(/^\/api\/integrations\/(whatsapp|instagram|telegram|website)$/);
      if (intMatch && method === 'PUT') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может изменять API-ключи и настройки интеграций' });
        }
        const provider = intMatch[1];
        const row = getIntegrationRow(db, provider);
        if (!row) return sendJson(res, 404, { error: 'Интеграция не найдена' });
        const { body } = await readJsonBody(req);
        const currentCfg = JSON.parse(row.config_json || '{}');
        const incomingCfg = body.config || {};
        const nextCfg = { ...currentCfg };

        for (const [k, v] of Object.entries(incomingCfg)) {
          if (k.startsWith('has_')) continue;
          if (SECRET_KEYS.includes(k)) {
            const valStr = String(v || '').trim();
            if (!valStr) {
              nextCfg[`${k}_enc`] = '';
            } else if (!valStr.includes('••••')) {
              nextCfg[`${k}_enc`] = encryptSecret(valStr);
            }
          } else {
            nextCfg[k] = v;
          }
        }

        const isEnabled = body.is_enabled !== undefined ? (body.is_enabled ? 1 : 0) : row.is_enabled;
        const now = nowLocalIso();
        db.prepare(`
          UPDATE integrations
          SET is_enabled = ?, config_json = ?, updated_at = ?
          WHERE provider = ?
        `).run(isEnabled, JSON.stringify(nextCfg), now, provider);

        db.prepare(`
          INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at)
          VALUES (?, 'update_integration', 'integration', ?, ?, ?)
        `).run(user.id, row.id, `Обновлена интеграция ${provider} (enabled=${isEnabled})`, now);

        return sendJson(res, 200, { integration: sanitizeIntegrationConfig(getIntegrationRow(db, provider)) });
      }

      const intTestMatch = pathname.match(/^\/api\/integrations\/(whatsapp|instagram|telegram|website)\/test$/);
      if (intTestMatch && method === 'POST') {
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Только Администратор может тестировать интеграции' });
        }
        const provider = intTestMatch[1];
        const channelMap = {
          whatsapp: 'WhatsApp',
          instagram: 'Instagram',
          telegram: 'Telegram',
          website: 'Сайт'
        };
        const { body } = await readJsonBody(req);
        const samplePhone = body.phone || '+7 776 555 01 99';
        const result = ingestInboundLead(db, {
          channel: channelMap[provider],
          contact_name: body.contact_name || `Тест (${channelMap[provider]})`,
          phone: samplePhone,
          whatsapp: provider === 'whatsapp' ? samplePhone : '',
          instagram_handle: provider === 'instagram' ? (body.instagram_handle || 'test_dasavto_client') : '',
          telegram_username: provider === 'telegram' ? (body.telegram_username || 'test_tg_client') : '',
          car_interest: body.car_interest || 'Hyundai Elantra 2022',
          body_type: 'Седан',
          down_payment_type: 'Без ПВ',
          message: body.message || `Тестовое входящее обращение через интеграцию ${channelMap[provider]}`
        }, { autoAssign: true, autoCreateClient: true });

        db.prepare('UPDATE integrations SET last_event_at = ? WHERE provider = ?').run(nowLocalIso(), provider);
        return sendJson(res, 201, { ok: true, result });
      }

      // --- NOTIFICATIONS ---
      if (pathname === '/api/notifications' && method === 'GET') {
        const items = db.prepare(`
          SELECT * FROM notifications
          WHERE user_id IS NULL OR user_id = ?
          ORDER BY is_read ASC, created_at DESC, id DESC
          LIMIT 30
        `).all(user.id);
        const unreadCount = items.filter((n) => !n.is_read).length;
        return sendJson(res, 200, { notifications: items, unread_count: unreadCount });
      }

      if (pathname === '/api/notifications/read-all' && method === 'POST') {
        db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id IS NULL OR user_id = ?').run(user.id);
        return sendJson(res, 200, { ok: true });
      }

      const notifMatch = pathname.match(/^\/api\/notifications\/(\d+)\/read$/);
      if (notifMatch && method === 'PATCH') {
        db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND (user_id IS NULL OR user_id = ?)').run(Number(notifMatch[1]), user.id);
        return sendJson(res, 200, { ok: true });
      }

      return sendJson(res, 404, { error: 'API endpoint not found' });
    } catch (err) {
      if (err.message === 'INVALID_JSON') {
        return sendJson(res, 400, { error: 'Некорректный JSON в теле запроса' });
      }
      if (err.message === 'PAYLOAD_TOO_LARGE') {
        return sendJson(res, 413, { error: 'Слишком большой размер запроса' });
      }
      console.error('API Error:', err);
      return sendJson(res, 500, { error: 'Внутренняя ошибка сервера' });
    }
  };
}

// --- WEBHOOK PAYLOAD EXTRACTORS ---
function extractWhatsAppLead(body) {
  const entry = body?.entry?.[0]?.changes?.[0]?.value;
  if (entry && Array.isArray(entry.messages) && entry.messages.length > 0) {
    const msg = entry.messages[0];
    const contact = entry.contacts?.[0];
    return {
      channel: 'WhatsApp',
      external_id: msg.id || '',
      contact_name: contact?.profile?.name || `WhatsApp +${msg.from}`,
      phone: msg.from || '',
      whatsapp: msg.from || '',
      message: msg.text?.body || body.message || 'Входящее сообщение WhatsApp',
      car_interest: body.car_interest || ''
    };
  }
  return {
    channel: 'WhatsApp',
    external_id: body.external_id || '',
    contact_name: body.contact_name || body.name || 'Клиент WhatsApp',
    phone: body.phone || body.from || '',
    whatsapp: body.whatsapp || body.phone || body.from || '',
    car_interest: body.car_interest || '',
    down_payment_type: body.down_payment_type || 'Без ПВ',
    message: body.message || body.text || ''
  };
}

function extractInstagramLead(body) {
  const messaging = body?.entry?.[0]?.messaging?.[0];
  if (messaging) {
    return {
      channel: 'Instagram',
      external_id: messaging.message?.mid || '',
      contact_name: body.contact_name || `@${messaging.sender?.id || 'ig_user'}`,
      instagram_handle: body.instagram_handle || messaging.sender?.username || messaging.sender?.id || '',
      phone: body.phone || '',
      message: messaging.message?.text || 'Входящее сообщение Instagram Direct',
      car_interest: body.car_interest || ''
    };
  }
  return {
    channel: 'Instagram',
    external_id: body.external_id || '',
    contact_name: body.contact_name || body.name || 'Клиент Instagram',
    phone: body.phone || '',
    instagram_handle: body.instagram_handle || body.username || '',
    car_interest: body.car_interest || '',
    down_payment_type: body.down_payment_type || 'Без ПВ',
    message: body.message || body.text || ''
  };
}

function extractTelegramLead(body) {
  const msg = body?.message;
  if (msg) {
    const first = msg.from?.first_name || '';
    const last = msg.from?.last_name || '';
    const fullName = `${first} ${last}`.trim() || msg.from?.username || 'Клиент Telegram';
    return {
      channel: 'Telegram',
      external_id: String(msg.message_id || ''),
      contact_name: fullName,
      phone: msg.contact?.phone_number || body.phone || '',
      telegram_username: msg.from?.username || '',
      message: msg.text || 'Сообщение в Telegram боте',
      car_interest: body.car_interest || ''
    };
  }
  return {
    channel: 'Telegram',
    external_id: body.external_id || '',
    contact_name: body.contact_name || body.name || 'Клиент Telegram',
    phone: body.phone || '',
    telegram_username: body.telegram_username || body.username || '',
    car_interest: body.car_interest || '',
    down_payment_type: body.down_payment_type || 'Без ПВ',
    message: body.message || body.text || ''
  };
}

// --- SCOPED QUERIES ---
function listLeads(db, user, searchParams) {
  const conditions = ['l.deleted_at IS NULL'];
  const params = [];

  if (user.role === 'manager') {
    if (user.can_view_unassigned) {
      conditions.push('(l.assigned_manager_id = ? OR l.assigned_manager_id IS NULL)');
      params.push(user.id);
    } else {
      conditions.push('l.assigned_manager_id = ?');
      params.push(user.id);
    }
  }

  const channel = searchParams.get('channel');
  if (channel && channel !== 'all') {
    conditions.push('l.channel = ?');
    params.push(channel);
  }

  const status = searchParams.get('status');
  if (status && status !== 'all') {
    conditions.push('l.status = ?');
    params.push(status);
  }

  const q = (searchParams.get('q') || '').trim().toLowerCase();
  if (q) {
    conditions.push(`(
      LOWER(l.contact_name) LIKE ? OR
      LOWER(l.phone) LIKE ? OR
      LOWER(l.car_interest) LIKE ? OR
      LOWER(l.message) LIKE ?
    )`);
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  return db.prepare(`
    SELECT l.*,
      e.name AS manager_name,
      dc.full_name AS duplicate_client_name,
      dc.phone AS duplicate_client_phone,
      dc.preferred_car AS duplicate_client_car,
      dc.source_channel AS duplicate_client_source
    FROM leads l
    LEFT JOIN employees e ON e.id = l.assigned_manager_id
    LEFT JOIN clients dc ON dc.id = l.duplicate_of_client_id
    ${where}
    ORDER BY CASE WHEN l.status = 'duplicate_pending' THEN 0 WHEN l.status = 'new' THEN 1 ELSE 2 END, l.created_at DESC, l.id DESC
  `).all(...params);
}

function listClients(db, user, searchParams) {
  const conditions = ['c.deleted_at IS NULL'];
  const params = [];

  if (user.role === 'manager') {
    conditions.push('c.assigned_manager_id = ?');
    params.push(user.id);
  }

  const q = (searchParams.get('q') || '').trim().toLowerCase();
  if (q) {
    conditions.push(`(
      LOWER(c.full_name) LIKE ? OR
      LOWER(c.phone) LIKE ? OR
      LOWER(c.preferred_car) LIKE ? OR
      LOWER(c.instagram_handle) LIKE ?
    )`);
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  const bodyType = searchParams.get('body_type');
  if (bodyType && bodyType !== 'all') {
    conditions.push('c.body_type = ?');
    params.push(bodyType);
  }

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  return db.prepare(`
    SELECT c.*,
      e.name AS manager_name,
      (SELECT COUNT(*) FROM deals d WHERE d.client_id = c.id) AS deals_count,
      (SELECT COUNT(*) FROM tasks t WHERE t.client_id = c.id AND t.status = 'pending') AS open_tasks_count,
      (SELECT COUNT(*) FROM communications cm WHERE cm.client_id = c.id) AS comms_count
    FROM clients c
    LEFT JOIN employees e ON e.id = c.assigned_manager_id
    ${where}
    ORDER BY c.updated_at DESC, c.id DESC
  `).all(...params);
}

function listDeals(db, user, searchParams) {
  const conditions = [];
  const params = [];

  if (user.role === 'manager') {
    conditions.push('d.assigned_manager_id = ?');
    params.push(user.id);
  }

  const stage = searchParams.get('stage');
  if (stage && stage !== 'all') {
    conditions.push('d.stage = ?');
    params.push(stage);
  }

  const outcome = searchParams.get('outcome');
  if (outcome && outcome !== 'all') {
    conditions.push('d.outcome = ?');
    params.push(outcome);
  }

  const managerId = searchParams.get('manager_id');
  if (managerId && managerId !== 'all' && user.role !== 'manager') {
    conditions.push('d.assigned_manager_id = ?');
    params.push(Number(managerId));
  }

  const q = (searchParams.get('q') || '').trim().toLowerCase();
  if (q) {
    conditions.push(`(
      LOWER(d.title) LIKE ? OR
      LOWER(d.car_brand) LIKE ? OR
      LOWER(d.car_model) LIKE ? OR
      LOWER(c.full_name) LIKE ? OR
      LOWER(c.phone) LIKE ?
    )`);
    const like = `%${q}%`;
    params.push(like, like, like, like, like);
  }

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  return db.prepare(`
    SELECT d.*,
      c.full_name AS client_name,
      c.phone AS client_phone,
      c.credit_history AS client_credit_history,
      e.name AS manager_name
    FROM deals d
    JOIN clients c ON c.id = d.client_id
    LEFT JOIN employees e ON e.id = d.assigned_manager_id
    ${where}
    ORDER BY d.updated_at DESC, d.id DESC
  `).all(...params);
}

function listTasks(db, user, searchParams) {
  const conditions = [];
  const params = [];
  const now = nowLocalIso().slice(0, 16);

  if (user.role === 'manager') {
    conditions.push('t.assigned_manager_id = ?');
    params.push(user.id);
  }

  const filter = searchParams.get('filter') || 'all';
  if (filter === 'overdue') {
    conditions.push("t.status = 'pending' AND substr(t.due_at, 1, 16) < ?");
    params.push(now);
  } else if (filter === 'pending') {
    conditions.push("t.status = 'pending'");
  } else if (filter === 'completed') {
    conditions.push("t.status = 'completed'");
  }

  const datePrefix = searchParams.get('date');
  if (datePrefix) {
    conditions.push('substr(t.due_at, 1, 10) = ?');
    params.push(datePrefix);
  }

  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  const rows = db.prepare(`
    SELECT t.*,
      c.full_name AS client_name,
      c.phone AS client_phone,
      d.title AS deal_title,
      e.name AS manager_name
    FROM tasks t
    LEFT JOIN clients c ON c.id = t.client_id
    LEFT JOIN deals d ON d.id = t.deal_id
    LEFT JOIN employees e ON e.id = t.assigned_manager_id
    ${where}
    ORDER BY t.status ASC, t.due_at ASC
  `).all(...params);

  return rows.map((t) => ({
    ...t,
    is_overdue: t.status === 'pending' && t.due_at.slice(0, 16) < now
  }));
}

function buildDashboardData(db, user) {
  const now = nowLocalIso().slice(0, 16);
  const managerFilter = user.role === 'manager' ? 'AND assigned_manager_id = ?' : '';
  const leadScope = user.role === 'manager'
    ? (user.can_view_unassigned ? 'AND (assigned_manager_id = ? OR assigned_manager_id IS NULL)' : 'AND assigned_manager_id = ?')
    : '';
  const mParam = user.role === 'manager' ? [user.id] : [];

  const activeDeals = db.prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(price_kzt), 0) AS total_kzt FROM deals WHERE outcome = 'open' ${managerFilter}`).get(...mParam);
  const wonDeals = db.prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(price_kzt), 0) AS total_kzt FROM deals WHERE outcome = 'won' ${managerFilter}`).get(...mParam);
  const newLeads = db.prepare(`SELECT COUNT(*) AS cnt FROM leads WHERE status IN ('new', 'in_progress') ${leadScope}`).get(...mParam);
  const dupLeads = db.prepare(`SELECT COUNT(*) AS cnt FROM leads WHERE status = 'duplicate_pending' ${leadScope}`).get(...mParam);
  const overdueTasks = db.prepare(`SELECT COUNT(*) AS cnt FROM tasks WHERE status = 'pending' AND substr(due_at, 1, 16) < ? ${managerFilter}`).get(now, ...mParam);
  const totalClients = db.prepare(`SELECT COUNT(*) AS cnt FROM clients WHERE 1=1 ${managerFilter}`).get(...mParam);

  const recentLeads = listLeads(db, user, new URLSearchParams()).slice(0, 6);
  const urgentTasks = listTasks(db, user, new URLSearchParams({ filter: 'pending' })).slice(0, 6);

  const channels = db.prepare(`
    SELECT channel, COUNT(*) AS cnt
    FROM leads
    WHERE 1=1 ${leadScope}
    GROUP BY channel
    ORDER BY cnt DESC
  `).all(...mParam);

  return {
    kpis: {
      active_deals_count: activeDeals.cnt,
      active_deals_sum: activeDeals.total_kzt,
      won_deals_count: wonDeals.cnt,
      won_deals_sum: wonDeals.total_kzt,
      new_leads_count: newLeads.cnt,
      duplicate_leads_count: dupLeads.cnt,
      overdue_tasks_count: overdueTasks.cnt,
      clients_count: totalClients.cnt
    },
    recent_leads: recentLeads,
    urgent_tasks: urgentTasks,
    channels
  };
}

function buildAnalyticsData(db, user) {
  const managerFilter = user.role === 'manager' ? 'AND assigned_manager_id = ?' : '';
  const mParam = user.role === 'manager' ? [user.id] : [];

  const stages = [
    { key: 'new_lead', label: 'Новая заявка' },
    { key: 'qualification', label: 'Выявление потребности' },
    { key: 'viewing', label: 'Подбор и показ авто' },
    { key: 'credit_application', label: 'Заявка на автокредит' },
    { key: 'closing', label: 'Оформление и выдача' },
    { key: 'won', label: 'Успешная сделка' },
    { key: 'lost', label: 'Неуспешная' }
  ];

  const funnel = stages.map((st) => {
    const row = db.prepare(`SELECT COUNT(*) AS cnt, COALESCE(SUM(price_kzt), 0) AS total_kzt FROM deals WHERE stage = ? ${managerFilter}`).get(st.key, ...mParam);
    return { ...st, count: row.cnt, sum_kzt: row.total_kzt };
  });

  const byChannel = db.prepare(`
    SELECT channel, COUNT(*) AS leads_count,
      SUM(CASE WHEN deal_id IS NOT NULL THEN 1 ELSE 0 END) AS converted_count
    FROM leads
    WHERE 1=1 ${user.role === 'manager' ? 'AND assigned_manager_id = ?' : ''}
    GROUP BY channel
    ORDER BY leads_count DESC
  `).all(...mParam);

  const byBodyType = db.prepare(`
    SELECT body_type, COUNT(*) AS cnt, COALESCE(SUM(price_kzt), 0) AS total_kzt
    FROM deals
    WHERE 1=1 ${managerFilter}
    GROUP BY body_type
    ORDER BY cnt DESC
  `).all(...mParam);

  const byFinancing = db.prepare(`
    SELECT CASE WHEN no_down_payment = 1 THEN 'Без первоначального взноса' ELSE 'С первоначальным взносом' END AS label,
      COUNT(*) AS cnt
    FROM deals
    WHERE 1=1 ${managerFilter}
    GROUP BY no_down_payment
  `).all(...mParam);

  const lossReasons = db.prepare(`
    SELECT COALESCE(NULLIF(loss_reason, ''), 'Причина не указана') AS reason, COUNT(*) AS cnt
    FROM deals
    WHERE outcome = 'lost' ${managerFilter}
    GROUP BY reason
    ORDER BY cnt DESC
  `).all(...mParam);

  const managersWhere = user.role === 'manager' ? 'WHERE e.id = ?' : "WHERE e.role IN ('manager', 'head', 'admin') AND e.is_active = 1";
  const managers = db.prepare(`
    SELECT e.id, e.name, e.role,
      (SELECT COUNT(*) FROM leads l WHERE l.assigned_manager_id = e.id) AS leads_count,
      (SELECT COUNT(*) FROM deals d WHERE d.assigned_manager_id = e.id AND d.outcome = 'open') AS open_deals,
      (SELECT COUNT(*) FROM deals d WHERE d.assigned_manager_id = e.id AND d.outcome = 'won') AS won_deals,
      (SELECT COUNT(*) FROM deals d WHERE d.assigned_manager_id = e.id AND d.outcome = 'lost') AS lost_deals,
      (SELECT COALESCE(SUM(d.price_kzt), 0) FROM deals d WHERE d.assigned_manager_id = e.id AND d.outcome = 'won') AS won_revenue_kzt,
      (SELECT COUNT(*) FROM tasks t WHERE t.assigned_manager_id = e.id AND t.status = 'pending' AND substr(t.due_at, 1, 16) < ?) AS overdue_tasks
    FROM employees e
    ${managersWhere}
    ORDER BY won_revenue_kzt DESC, won_deals DESC
  `).all(nowLocalIso().slice(0, 16), ...mParam);

  return { funnel, by_channel: byChannel, by_body_type: byBodyType, by_financing: byFinancing, loss_reasons: lossReasons, managers };
}

async function syncSupabaseWebsiteLeads(db) {
  try {
    const rows = await listWebsiteLeadsFromSupabase(50);
    if (!rows.length) return;
    for (const row of rows) {
      const extId = `sb_${row.id}`;
      const exists = db.prepare('SELECT id FROM leads WHERE external_id = ? LIMIT 1').get(extId);
      if (exists) continue;
      ingestInboundLead(db, {
        channel: 'Сайт',
        external_id: extId,
        contact_name: row.contact_name,
        phone: row.phone,
        whatsapp: row.phone,
        car_interest: row.car_interest || '',
        body_type: row.body_type || 'Седан',
        car_condition: row.car_condition || 'Любой',
        down_payment_type: row.down_payment_type || 'Без ПВ',
        credit_history_note: row.credit_history_note || '',
        message: row.message || ''
      }, { autoAssign: true, autoCreateClient: true });
    }
  } catch (err) {
    console.error('Supabase sync read error:', err.message);
  }
}

module.exports = { createApiHandler };
