const { normalizePhone, normalizeHandle } = require('../utils/crypto');

function nowLocalIso() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/**
 * Find an existing client matching normalized phone, WhatsApp, Instagram, or Telegram handle.
 */
function findMatchingClient(db, { phone, whatsapp, instagram_handle, telegram_username }) {
  const phoneNorm = normalizePhone(phone) || normalizePhone(whatsapp);
  const igNorm = normalizeHandle(instagram_handle);
  const tgNorm = normalizeHandle(telegram_username);

  if (phoneNorm) {
    const byPhone = db.prepare(`
      SELECT * FROM clients
      WHERE phone_normalized = ? AND phone_normalized != ''
      LIMIT 1
    `).get(phoneNorm);
    if (byPhone) return byPhone;
  }

  if (igNorm) {
    const byIg = db.prepare(`
      SELECT * FROM clients
      WHERE LOWER(REPLACE(instagram_handle, '@', '')) = ? AND instagram_handle != ''
      LIMIT 1
    `).get(igNorm);
    if (byIg) return byIg;
  }

  if (tgNorm) {
    const byTg = db.prepare(`
      SELECT * FROM clients
      WHERE LOWER(REPLACE(telegram_username, '@', '')) = ? AND telegram_username != ''
      LIMIT 1
    `).get(tgNorm);
    if (byTg) return byTg;
  }

  return null;
}

/**
 * Pick an active manager via least-loaded / round-robin when auto-assigning website leads.
 */
function pickAutoAssignManagerId(db) {
  const row = db.prepare(`
    SELECT e.id, COUNT(l.id) AS active_leads
    FROM employees e
    LEFT JOIN leads l ON l.assigned_manager_id = e.id AND l.status IN ('new', 'in_progress')
    WHERE e.role = 'manager' AND e.is_active = 1
    GROUP BY e.id
    ORDER BY active_leads ASC, e.id ASC
    LIMIT 1
  `).get();
  return row ? row.id : null;
}

/**
 * Unified inbound lead ingestion with automatic client creation and duplicate protection.
 */
function ingestInboundLead(db, payload, options = {}) {
  const now = nowLocalIso();
  const channel = String(payload.channel || 'Сайт').trim();
  const contactName = String(payload.contact_name || payload.name || 'Новый клиент').trim();
  const phone = String(payload.phone || '').trim();
  const whatsapp = String(payload.whatsapp || (channel === 'WhatsApp' ? phone : '')).trim();
  const instagramHandle = normalizeHandle(payload.instagram_handle || '');
  const telegramUsername = normalizeHandle(payload.telegram_username || '');
  const phoneNorm = normalizePhone(phone) || normalizePhone(whatsapp);

  const carInterest = String(payload.car_interest || '').trim();
  const bodyType = String(payload.body_type || 'Седан').trim();
  const carCondition = String(payload.car_condition || 'Любой').trim();
  const downPaymentType = String(payload.down_payment_type || 'Без ПВ').trim();
  const creditHistoryNote = String(payload.credit_history_note || '').trim();
  const message = String(payload.message || '').trim();
  const externalId = String(payload.external_id || '').trim();

  const existingClient = findMatchingClient(db, {
    phone,
    whatsapp,
    instagram_handle: instagramHandle,
    telegram_username: telegramUsername
  });

  db.exec('BEGIN');
  try {
    let clientId = null;
    let duplicateOfClientId = null;
    let isDuplicate = 0;
    let status = 'new';
    let assignedManagerId = payload.assigned_manager_id || null;

    if (existingClient) {
      duplicateOfClientId = existingClient.id;
      isDuplicate = 1;
      status = 'duplicate_pending';
      assignedManagerId = assignedManagerId || existingClient.assigned_manager_id;
    } else {
      if (!assignedManagerId && options.autoAssign) {
        assignedManagerId = pickAutoAssignManagerId(db);
      }
      if (options.autoCreateClient !== false) {
        const clientRes = db.prepare(`
          INSERT INTO clients (
            full_name, phone, phone_normalized, whatsapp, instagram_handle, telegram_username,
            city, preferred_car, body_type, car_condition, down_payment_ready, credit_history,
            assigned_manager_id, source_channel, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, 'Астана', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          contactName,
          phone,
          phoneNorm,
          whatsapp,
          instagramHandle,
          telegramUsername,
          carInterest,
          bodyType,
          carCondition,
          downPaymentType,
          creditHistoryNote || 'Не указана',
          assignedManagerId,
          channel,
          message ? `Первичное обращение (${channel}): ${message}` : '',
          now,
          now
        );
        clientId = Number(clientRes.lastInsertRowid);
      }
    }

    const leadRes = db.prepare(`
      INSERT INTO leads (
        channel, external_id, contact_name, phone, phone_normalized, whatsapp, instagram_handle, telegram_username,
        car_interest, body_type, car_condition, down_payment_type, credit_history_note, message,
        status, client_id, duplicate_of_client_id, is_duplicate, assigned_manager_id, deal_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
    `).run(
      channel,
      externalId,
      contactName,
      phone,
      phoneNorm,
      whatsapp,
      instagramHandle,
      telegramUsername,
      carInterest,
      bodyType,
      carCondition,
      downPaymentType,
      creditHistoryNote,
      message,
      status,
      clientId,
      duplicateOfClientId,
      isDuplicate,
      assignedManagerId,
      now,
      now
    );

    const leadId = Number(leadRes.lastInsertRowid);

    if (clientId && message) {
      db.prepare(`
        INSERT INTO communications (client_id, lead_id, deal_id, channel, direction, content, author_id, created_at)
        VALUES (?, ?, NULL, ?, 'inbound', ?, NULL, ?)
      `).run(clientId, leadId, channel, message, now);
    }

    if (isDuplicate && existingClient) {
      db.prepare(`
        INSERT INTO notifications (user_id, type, title, body, entity_type, entity_id, is_read, created_at)
        VALUES (?, 'duplicate_lead', ?, ?, 'lead', ?, 0, ?)
      `).run(
        existingClient.assigned_manager_id || null,
        'Обнаружен дубль клиента',
        `${contactName} (${phone || instagramHandle || telegramUsername}) повторно обратился через ${channel}. Совпадение с карточкой «${existingClient.full_name}».`,
        leadId,
        now
      );
    } else {
      db.prepare(`
        INSERT INTO notifications (user_id, type, title, body, entity_type, entity_id, is_read, created_at)
        VALUES (?, 'new_lead', ?, ?, 'lead', ?, 0, ?)
      `).run(
        assignedManagerId,
        `Новая заявка (${channel})`,
        `${contactName}${carInterest ? ' — ' + carInterest : ''}`,
        leadId,
        now
      );
    }

    db.exec('COMMIT');

    const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
    return { lead, existingClient: existingClient || null, createdClientId: clientId };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Merge a duplicate lead into an existing client card while preserving full communication history.
 */
function mergeLeadIntoClient(db, { leadId, targetClientId, userId }) {
  const now = nowLocalIso();
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
  if (!lead) throw new Error('LEAD_NOT_FOUND');

  const clientId = targetClientId || lead.duplicate_of_client_id;
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId);
  if (!client) throw new Error('CLIENT_NOT_FOUND');

  db.exec('BEGIN');
  try {
    const mergedPhone = client.phone || lead.phone;
    const mergedPhoneNorm = client.phone_normalized || lead.phone_normalized || normalizePhone(mergedPhone);
    const mergedWhatsapp = client.whatsapp || lead.whatsapp;
    const mergedIg = client.instagram_handle || lead.instagram_handle;
    const mergedTg = client.telegram_username || lead.telegram_username;
    const mergedCar = client.preferred_car || lead.car_interest;

    let mergedNotes = client.notes || '';
    if (lead.car_interest && client.preferred_car && !client.preferred_car.toLowerCase().includes(lead.car_interest.toLowerCase())) {
      mergedNotes = `${mergedNotes ? mergedNotes + '\n' : ''}[${lead.channel}] Дополнительный интерес: ${lead.car_interest}`;
    }

    db.prepare(`
      UPDATE clients
      SET phone = ?, phone_normalized = ?, whatsapp = ?, instagram_handle = ?, telegram_username = ?,
          preferred_car = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(
      mergedPhone,
      mergedPhoneNorm,
      mergedWhatsapp,
      mergedIg,
      mergedTg,
      mergedCar,
      mergedNotes,
      now,
      client.id
    );

    if (lead.message) {
      db.prepare(`
        INSERT INTO communications (client_id, lead_id, deal_id, channel, direction, content, author_id, created_at)
        VALUES (?, ?, NULL, ?, 'inbound', ?, NULL, ?)
      `).run(client.id, lead.id, lead.channel, lead.message, lead.created_at || now);
    }

    db.prepare(`
      INSERT INTO communications (client_id, lead_id, deal_id, channel, direction, content, author_id, created_at)
      VALUES (?, ?, NULL, ?, 'system', ?, ?, ?)
    `).run(
      client.id,
      lead.id,
      lead.channel,
      `Объединено повторное обращение #${lead.id} (${lead.channel}) в единую карточку клиента.`,
      userId,
      now
    );

    db.prepare(`
      UPDATE leads
      SET status = 'merged', client_id = ?, duplicate_of_client_id = ?, updated_at = ?
      WHERE id = ?
    `).run(client.id, client.id, now, lead.id);

    db.prepare(`
      UPDATE notifications
      SET is_read = 1
      WHERE entity_type = 'lead' AND entity_id = ? AND type = 'duplicate_lead'
    `).run(lead.id);

    db.prepare(`
      INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at)
      VALUES (?, 'merge_duplicate_lead', 'client', ?, ?, ?)
    `).run(userId, client.id, `Заявка #${lead.id} (${lead.channel}) объединена с клиентом #${client.id}`, now);

    db.exec('COMMIT');
    return {
      client: db.prepare('SELECT * FROM clients WHERE id = ?').get(client.id),
      lead: db.prepare('SELECT * FROM leads WHERE id = ?').get(lead.id)
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Convert a lead into an active deal (auto-creating client if needed).
 */
function convertLeadToDeal(db, { leadId, userId, dealInput = {} }) {
  const now = nowLocalIso();
  const lead = db.prepare('SELECT * FROM leads WHERE id = ?').get(leadId);
  if (!lead) throw new Error('LEAD_NOT_FOUND');

  db.exec('BEGIN');
  try {
    let clientId = lead.client_id || lead.duplicate_of_client_id;
    if (!clientId) {
      const cRes = db.prepare(`
        INSERT INTO clients (
          full_name, phone, phone_normalized, whatsapp, instagram_handle, telegram_username,
          city, preferred_car, body_type, car_condition, down_payment_ready, credit_history,
          assigned_manager_id, source_channel, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'Астана', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        lead.contact_name,
        lead.phone,
        lead.phone_normalized,
        lead.whatsapp,
        lead.instagram_handle,
        lead.telegram_username,
        lead.car_interest,
        lead.body_type || 'Седан',
        lead.car_condition || 'С пробегом',
        lead.down_payment_type || 'Без ПВ',
        lead.credit_history_note || 'Не указана',
        dealInput.assigned_manager_id || lead.assigned_manager_id || userId,
        lead.channel,
        lead.message || '',
        now,
        now
      );
      clientId = Number(cRes.lastInsertRowid);
    }

    const assignedManagerId = Number(dealInput.assigned_manager_id || lead.assigned_manager_id || userId);
    const carBrand = String(dealInput.car_brand || (lead.car_interest ? lead.car_interest.split(' ')[0] : 'Авто')).trim();
    const carModel = String(dealInput.car_model || (lead.car_interest ? lead.car_interest.split(' ').slice(1).join(' ') : 'По запросу')).trim();
    const title = String(dealInput.title || `${carBrand} ${carModel}`.trim() + ` — ${lead.contact_name}`);
    const priceKzt = Number(dealInput.price_kzt || 0);
    const noDownPayment = dealInput.no_down_payment !== undefined ? (dealInput.no_down_payment ? 1 : 0) : (lead.down_payment_type === 'Без ПВ' ? 1 : 0);
    const downPaymentKzt = Number(dealInput.down_payment_kzt || 0);
    const stage = dealInput.stage || 'qualification';

    const dealRes = db.prepare(`
      INSERT INTO deals (
        title, client_id, lead_id, car_brand, car_model, car_year, car_condition, body_type,
        price_kzt, down_payment_kzt, no_down_payment, credit_history_type,
        stage, outcome, loss_reason, assigned_manager_id, created_at, updated_at, closed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', '', ?, ?, ?, NULL)
    `).run(
      title,
      clientId,
      lead.id,
      carBrand,
      carModel,
      dealInput.car_year ? Number(dealInput.car_year) : null,
      dealInput.car_condition || (lead.car_condition === 'Новый' ? 'Новый' : 'С пробегом'),
      dealInput.body_type || lead.body_type || 'Седан',
      priceKzt,
      downPaymentKzt,
      noDownPayment,
      dealInput.credit_history_type || 'Любая КИ',
      stage,
      assignedManagerId,
      now,
      now
    );

    const dealId = Number(dealRes.lastInsertRowid);

    db.prepare(`
      UPDATE leads
      SET status = 'qualified', client_id = ?, deal_id = ?, assigned_manager_id = ?, updated_at = ?
      WHERE id = ?
    `).run(clientId, dealId, assignedManagerId, now, lead.id);

    db.prepare(`
      INSERT INTO communications (client_id, lead_id, deal_id, channel, direction, content, author_id, created_at)
      VALUES (?, ?, ?, ?, 'system', ?, ?, ?)
    `).run(clientId, lead.id, dealId, lead.channel, `Заявка #${lead.id} переведена в сделку #${dealId} (${title}).`, userId, now);

    db.exec('COMMIT');
    return {
      deal: db.prepare('SELECT * FROM deals WHERE id = ?').get(dealId),
      client: db.prepare('SELECT * FROM clients WHERE id = ?').get(clientId)
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = {
  nowLocalIso,
  findMatchingClient,
  ingestInboundLead,
  mergeLeadIntoClient,
  convertLeadToDeal
};
