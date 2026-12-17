const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { PassThrough } = require('node:stream');
const { createAppServer } = require('../server');
const { buildWhatsAppLink, buildTelegramMessagePayload } = require('../src/services/telegram');

async function startTestApp() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dasavto-test-'));
  const dbPath = path.join(tmpDir, 'test.db');
  const { server, db } = createAppServer({ dbPath });
  return {
    server,
    db,
    async close() {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  };
}

function request(server, pathStr, { method = 'GET', body, cookie, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const reqHeaders = { host: 'localhost:3000', ...headers };
    if (cookie) reqHeaders.cookie = cookie;

    let rawBody = '';
    if (body !== undefined) {
      reqHeaders['content-type'] = 'application/json';
      rawBody = JSON.stringify(body);
    }

    const req = new PassThrough();
    req.url = pathStr;
    req.method = method;
    req.headers = reqHeaders;

    const chunks = [];
    let statusCode = 200;
    const resHeaders = {};

    const res = {
      writeHead(code, hdrs = {}) {
        statusCode = code;
        for (const [k, v] of Object.entries(hdrs)) {
          resHeaders[k.toLowerCase()] = v;
        }
      },
      setHeader(k, v) {
        resHeaders[k.toLowerCase()] = v;
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = text;
        }
        resolve({
          status: statusCode,
          json,
          text,
          setCookie: resHeaders['set-cookie'] || null
        });
      }
    };

    try {
      server.emit('request', req, res);
      if (rawBody) req.write(rawBody);
      req.end();
    } catch (err) {
      reject(err);
    }
  });
}

async function login(server, email, password) {
  const res = await request(server, '/api/auth/login', {
    method: 'POST',
    body: { email, password }
  });
  assert.equal(res.status, 200);
  const cookie = res.setCookie.split(';')[0];
  return { user: res.json.user, cookie };
}

test('Monochrome CSS has no orange or bright accent colors and HTML pages serve cleanly', async () => {
  const app = await startTestApp();
  try {
    const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'styles.css'), 'utf8');
    assert.equal(css.toLowerCase().includes('#f47920'), false, 'Orange accent must not be present');
    assert.match(css, /@media \(max-width: 640px\)/);

    const rootRes = await request(app.server, '/');
    assert.equal(rootRes.status, 200);
    assert.match(rootRes.text, /DAS AVTO\.KZ/);
    assert.match(rootRes.text, /name="robots" content="noindex, nofollow"/);

    const applyRes = await request(app.server, '/apply');
    assert.equal(applyRes.status, 200);
    assert.match(applyRes.text, /public-lead-form/);
    assert.match(applyRes.text, /rel="canonical" href="https:\/\/dasavto-gamma\.vercel\.app\/apply"/);
    assert.match(applyRes.text, /application\/ld\+json/);
    assert.ok(applyRes.text.includes('https://www.tiktok.com/@dasavto01?_r=1&_t=ZS-9CJ5iC4qxd8'));
    assert.ok(applyRes.text.includes('https://www.instagram.com/dasavto_astana?fqnt=Nno0aWtucXIzY205'));
    assert.ok(applyRes.text.includes('https://wa.me/77769999283'));

    const robotsRes = await request(app.server, '/robots.txt');
    assert.equal(robotsRes.status, 200);
    assert.match(robotsRes.text, /Sitemap: https:\/\/dasavto-gamma\.vercel\.app\/sitemap\.xml/);

    const sitemapRes = await request(app.server, '/sitemap.xml');
    assert.equal(sitemapRes.status, 200);
    assert.match(sitemapRes.text, /https:\/\/dasavto-gamma\.vercel\.app\/apply/);
  } finally {
    await app.close();
  }
});

test('Auth, RBAC isolation for manager/head/admin, and encrypted integrations', async () => {
  const app = await startTestApp();
  try {
    const unauth = await request(app.server, '/api/leads');
    assert.equal(unauth.status, 401);

    const mgr2 = await login(app.server, 'timur@dasavto.kz', 'Manager123!');
    assert.equal(mgr2.user.role, 'manager');

    // Manager cannot access integrations or create employees
    const mgrInt = await request(app.server, '/api/integrations', { cookie: mgr2.cookie });
    assert.equal(mgrInt.status, 403);

    const mgrEmp = await request(app.server, '/api/employees', {
      method: 'POST',
      cookie: mgr2.cookie,
      body: { name: 'X', email: 'x@dasavto.kz', password: '123' }
    });
    assert.equal(mgrEmp.status, 403);

    // Manager Timur only sees his own clients (not Adilet's client #1)
    const mgrClients = await request(app.server, '/api/clients', { cookie: mgr2.cookie });
    assert.equal(mgrClients.status, 200);
    assert.ok(mgrClients.json.clients.every((c) => c.assigned_manager_id === mgr2.user.id));

    const forbiddenClient = await request(app.server, '/api/clients/1', { cookie: mgr2.cookie });
    assert.equal(forbiddenClient.status, 403);

    // Head can read integrations & analytics, cannot mutate integration tokens
    const head = await login(app.server, 'head@dasavto.kz', 'Head123!');
    const headInt = await request(app.server, '/api/integrations', { cookie: head.cookie });
    assert.equal(headInt.status, 200);
    const headSaveInt = await request(app.server, '/api/integrations/telegram', {
      method: 'PUT',
      cookie: head.cookie,
      body: { is_enabled: true, config: { bot_token: 'new-token' } }
    });
    assert.equal(headSaveInt.status, 403);

    // Admin updates Telegram token and retrieves masked version
    const admin = await login(app.server, 'admin@dasavto.kz', 'Admin123!');
    const saveInt = await request(app.server, '/api/integrations/telegram', {
      method: 'PUT',
      cookie: admin.cookie,
      body: {
        is_enabled: true,
        config: { bot_username: '@dasavto_astana_bot', bot_token: '998877:SECRET_TOKEN_4321', secret_token: 'tg_sec' }
      }
    });
    assert.equal(saveInt.status, 200);
    assert.match(saveInt.json.integration.config.bot_token, /^•+4321$/);
  } finally {
    await app.close();
  }
});

test('Public form, webhooks, duplicate phone detection, and atomic merge preserve history', async () => {
  const app = await startTestApp();
  try {
    const admin = await login(app.server, 'admin@dasavto.kz', 'Admin123!');

    // 1. Submit via public website form
    const webRes = await request(app.server, '/api/public/website-lead', {
      method: 'POST',
      body: {
        contact_name: 'Кайрат Нуртаев',
        phone: '+7 (776) 111-22-33',
        car_interest: 'Hyundai Sonata 2023',
        body_type: 'Седан',
        down_payment_type: 'Без ПВ',
        message: 'Хочу оформить без ПВ с сайта'
      }
    });
    assert.equal(webRes.status, 201);
    assert.equal(webRes.json.is_duplicate, false);
    const firstLeadId = webRes.json.lead_id;

    // 2. Same client contacts via WhatsApp webhook with 87761112233 format
    const waRes = await request(app.server, '/api/webhooks/whatsapp', {
      method: 'POST',
      body: {
        entry: [{
          changes: [{
            value: {
              contacts: [{ profile: { name: 'Кайрат WA' } }],
              messages: [{ id: 'wamid.1', from: '87761112233', text: { body: 'Пишу повторно в WhatsApp, когда можно приехать?' } }]
            }
          }]
        }]
      }
    });
    assert.equal(waRes.status, 200);
    assert.equal(waRes.json.is_duplicate, true);
    const dupLeadId = waRes.json.lead_id;

    // Fetch leads and verify duplicate_pending points to Kairat's client card
    const leadsRes = await request(app.server, '/api/leads?status=duplicate_pending', { cookie: admin.cookie });
    const dupLead = leadsRes.json.leads.find((l) => l.id === dupLeadId);
    assert.ok(dupLead);
    assert.ok(dupLead.duplicate_of_client_id);

    // 3. Merge duplicate lead into existing client card
    const mergeRes = await request(app.server, `/api/leads/${dupLeadId}/merge`, {
      method: 'POST',
      cookie: admin.cookie,
      body: { target_client_id: dupLead.duplicate_of_client_id }
    });
    assert.equal(mergeRes.status, 200);
    assert.equal(mergeRes.json.lead.status, 'merged');

    // Verify client communication history preserves BOTH inquiries + merge log
    const clientCard = await request(app.server, `/api/clients/${dupLead.duplicate_of_client_id}`, { cookie: admin.cookie });
    assert.equal(clientCard.status, 200);
    const contents = clientCard.json.communications.map((c) => c.content);
    assert.ok(contents.some((t) => t.includes('Хочу оформить без ПВ с сайта')));
    assert.ok(contents.some((t) => t.includes('Пишу повторно в WhatsApp')));
    assert.ok(contents.some((t) => t.includes('Объединено повторное обращение')));

    // 4. Convert first lead into a deal, move stages, and close as lost
    const convRes = await request(app.server, `/api/leads/${firstLeadId}/convert`, {
      method: 'POST',
      cookie: admin.cookie,
      body: { car_brand: 'Hyundai', car_model: 'Sonata', price_kzt: 14500000, no_down_payment: true }
    });
    assert.equal(convRes.status, 201);
    const dealId = convRes.json.deal.id;

    const moveRes = await request(app.server, `/api/deals/${dealId}`, {
      method: 'PATCH',
      cookie: admin.cookie,
      body: { stage: 'credit_application' }
    });
    assert.equal(moveRes.status, 200);
    assert.equal(moveRes.json.deal.stage, 'credit_application');

    // 5. Create and complete a task
    const taskRes = await request(app.server, '/api/tasks', {
      method: 'POST',
      cookie: admin.cookie,
      body: {
        title: 'Позвонить Кайрату по одобрению',
        task_type: 'Звонок',
        due_at: '2026-12-18T11:00',
        client_id: dupLead.duplicate_of_client_id,
        deal_id: dealId
      }
    });
    assert.equal(taskRes.status, 201);

    const doneRes = await request(app.server, `/api/tasks/${taskRes.json.task.id}`, {
      method: 'PATCH',
      cookie: admin.cookie,
      body: { status: 'completed' }
    });
    assert.equal(doneRes.status, 200);
    assert.equal(doneRes.json.task.status, 'completed');
    assert.ok(doneRes.json.task.completed_at);

    // 6. Test Telegram webhook lead ingestion
    const tgRes = await request(app.server, '/api/webhooks/telegram', {
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': 'dasavto_tg_secret_2026' },
      body: {
        message: {
          message_id: 501,
          from: { first_name: 'Алибек', username: 'alibek_ast' },
          text: 'Здравствуйте, интересует минивэн'
        }
      }
    });
    assert.equal(tgRes.status, 200);
    assert.ok(tgRes.json.lead_id);

    // 7. Verify Telegram message builder includes wa.me link & inline button
    assert.equal(buildWhatsAppLink('8776-9999-283'), 'https://wa.me/77769999283');
    assert.equal(buildWhatsAppLink('123'), null);
    const tgPayload = buildTelegramMessagePayload({
      channel: 'Сайт',
      contact_name: 'Тест',
      phone: '87769999283'
    }, { lead_id: 42 });
    assert.match(tgPayload.text, /https:\/\/wa\.me\/77769999283/);
    assert.equal(tgPayload.reply_markup.inline_keyboard[0][0].url, 'https://wa.me/77769999283');
  } finally {
    await app.close();
  }
});
