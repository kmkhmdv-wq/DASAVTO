const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword, normalizePhone, encryptSecret } = require('../utils/crypto');

const DEFAULT_DB_PATH = process.env.VERCEL
  ? path.join(os.tmpdir(), 'dasavto_crm.db')
  : path.join(process.cwd(), 'data', 'dasavto_crm.db');

function createDatabase(dbPath = DEFAULT_DB_PATH) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  initSchema(db);
  seedIfEmpty(db);
  return db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      role TEXT NOT NULL CHECK (role IN ('admin', 'head', 'manager')),
      password_hash TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      can_view_unassigned INTEGER NOT NULL DEFAULT 1,
      can_merge_duplicates INTEGER NOT NULL DEFAULT 1,
      can_export INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      phone_normalized TEXT NOT NULL DEFAULT '',
      whatsapp TEXT NOT NULL DEFAULT '',
      instagram_handle TEXT NOT NULL DEFAULT '',
      telegram_username TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT 'Астана',
      preferred_car TEXT NOT NULL DEFAULT '',
      body_type TEXT NOT NULL DEFAULT 'Седан',
      car_condition TEXT NOT NULL DEFAULT 'С пробегом',
      down_payment_ready TEXT NOT NULL DEFAULT 'Без ПВ',
      credit_history TEXT NOT NULL DEFAULT 'Не указана',
      assigned_manager_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      source_channel TEXT NOT NULL DEFAULT 'Instagram',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_clients_phone_norm ON clients(phone_normalized);
    CREATE INDEX IF NOT EXISTS idx_clients_ig ON clients(instagram_handle);
    CREATE INDEX IF NOT EXISTS idx_clients_tg ON clients(telegram_username);

    CREATE TABLE IF NOT EXISTS deals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      lead_id INTEGER,
      car_brand TEXT NOT NULL DEFAULT '',
      car_model TEXT NOT NULL DEFAULT '',
      car_year INTEGER,
      car_condition TEXT NOT NULL DEFAULT 'С пробегом',
      body_type TEXT NOT NULL DEFAULT 'Седан',
      price_kzt INTEGER NOT NULL DEFAULT 0,
      down_payment_kzt INTEGER NOT NULL DEFAULT 0,
      no_down_payment INTEGER NOT NULL DEFAULT 1,
      credit_history_type TEXT NOT NULL DEFAULT 'Любая КИ',
      stage TEXT NOT NULL DEFAULT 'new_lead' CHECK (
        stage IN ('new_lead', 'qualification', 'viewing', 'credit_application', 'closing', 'won', 'lost')
      ),
      outcome TEXT NOT NULL DEFAULT 'open' CHECK (outcome IN ('open', 'won', 'lost')),
      loss_reason TEXT NOT NULL DEFAULT '',
      assigned_manager_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel TEXT NOT NULL,
      external_id TEXT NOT NULL DEFAULT '',
      contact_name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      phone_normalized TEXT NOT NULL DEFAULT '',
      whatsapp TEXT NOT NULL DEFAULT '',
      instagram_handle TEXT NOT NULL DEFAULT '',
      telegram_username TEXT NOT NULL DEFAULT '',
      car_interest TEXT NOT NULL DEFAULT '',
      body_type TEXT NOT NULL DEFAULT 'Седан',
      car_condition TEXT NOT NULL DEFAULT 'Любой',
      down_payment_type TEXT NOT NULL DEFAULT 'Без ПВ',
      credit_history_note TEXT NOT NULL DEFAULT '',
      message TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'new' CHECK (
        status IN ('new', 'in_progress', 'qualified', 'duplicate_pending', 'merged', 'closed')
      ),
      client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      duplicate_of_client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      is_duplicate INTEGER NOT NULL DEFAULT 0,
      assigned_manager_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS communications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL,
      deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
      channel TEXT NOT NULL,
      direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'system')),
      content TEXT NOT NULL,
      author_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      task_type TEXT NOT NULL DEFAULT 'Звонок',
      description TEXT NOT NULL DEFAULT '',
      due_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
      priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal')),
      client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
      deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
      assigned_manager_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      created_by_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      completed_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS integrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL UNIQUE CHECK (provider IN ('whatsapp', 'instagram', 'telegram', 'website')),
      name TEXT NOT NULL,
      is_enabled INTEGER NOT NULL DEFAULT 0,
      config_json TEXT NOT NULL DEFAULT '{}',
      webhook_path TEXT NOT NULL,
      last_event_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id INTEGER,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id INTEGER,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
  `);
}

function isoOffset(daysOffset, hours = 10, minutes = 0) {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  d.setHours(hours, minutes, 0, 0);
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;
}

function seedIfEmpty(db) {
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM employees').get();
  if (countRow.cnt > 0) return;

  const now = isoOffset(0, 12, 0);

  const insertEmp = db.prepare(`
    INSERT INTO employees (name, email, phone, role, password_hash, is_active, can_view_unassigned, can_merge_duplicates, can_export, created_at)
    VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
  `);

  const adminId = insertEmp.run('Ерлан Сериков', 'admin@dasavto.kz', '+7 776 999 92 83', 'admin', hashPassword('Admin123!'), 1, 1, 1, isoOffset(-30, 9, 0)).lastInsertRowid;
  const headId = insertEmp.run('Данияр Кенжебаев', 'head@dasavto.kz', '+7 701 555 12 34', 'head', hashPassword('Head123!'), 1, 1, 1, isoOffset(-25, 9, 0)).lastInsertRowid;
  const mgr1Id = insertEmp.run('Адилет Нурланов', 'adilet@dasavto.kz', '+7 775 234 56 78', 'manager', hashPassword('Manager123!'), 1, 1, 0, isoOffset(-20, 9, 0)).lastInsertRowid;
  const mgr2Id = insertEmp.run('Тимур Касымов', 'timur@dasavto.kz', '+7 707 876 54 32', 'manager', hashPassword('Manager123!'), 0, 1, 0, isoOffset(-15, 9, 0)).lastInsertRowid;

  const insertClient = db.prepare(`
    INSERT INTO clients (
      full_name, phone, phone_normalized, whatsapp, instagram_handle, telegram_username,
      city, preferred_car, body_type, car_condition, down_payment_ready, credit_history,
      assigned_manager_id, source_channel, notes, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const c1 = insertClient.run(
    'Азамат Болатов', '+7 701 445 11 22', normalizePhone('+7 701 445 11 22'),
    '+7 701 445 11 22', 'azamat_astana01', '', 'Астана',
    'Hyundai Elantra 2022', 'Седан', 'С пробегом', 'Без ПВ', 'Сложная / просрочки',
    mgr1Id, 'Instagram', 'Увидел Reels с паркинга, интересует автокредит без первоначального взноса.',
    isoOffset(-4, 14, 10), isoOffset(-1, 16, 20)
  ).lastInsertRowid;

  const c2 = insertClient.run(
    'Нурлан Сагынтаев', '+7 777 320 88 99', normalizePhone('+7 777 320 88 99'),
    '+7 777 320 88 99', '', 'nurlan_ast', 'Астана',
    'Toyota Alphard 2020', 'Минивэн', 'С пробегом', 'Без ПВ', 'Хорошая',
    mgr1Id, 'TikTok', 'Семья 5 человек, нужен просторный минивэн в кредит без ПВ.',
    isoOffset(-3, 11, 30), isoOffset(0, 10, 15)
  ).lastInsertRowid;

  const c3 = insertClient.run(
    'Айдос Жумабеков', '+7 705 901 44 55', normalizePhone('+7 705 901 44 55'),
    '+7 705 901 44 55', 'aidos_zh', '', 'Астана',
    'Kia K5 2023', 'Седан', 'Новый', 'Есть ПВ', 'Хорошая',
    mgr2Id, 'Сайт', 'Готов подъехать на ул. Акмешит 15а, 3 этаж на осмотр.',
    isoOffset(-5, 16, 0), isoOffset(-1, 12, 0)
  ).lastInsertRowid;

  const c4 = insertClient.run(
    'Бауыржан Омаров', '+7 747 612 33 44', normalizePhone('+7 747 612 33 44'),
    '+7 747 612 33 44', '', '', 'Астана',
    'Hyundai Staria 2024', 'Минивэн', 'Новый', 'Без ПВ', 'Отсутствует',
    mgr2Id, 'Телефон', 'Звонил на 8776-9999-283, нулевой кредитный рейтинг, подаём в банки-партнёры.',
    isoOffset(-2, 13, 45), isoOffset(0, 9, 30)
  ).lastInsertRowid;

  const c5 = insertClient.run(
    'Мади Есенов', '+7 702 778 90 12', normalizePhone('+7 702 778 90 12'),
    '+7 702 778 90 12', 'madi_esenov', 'madi_kz', 'Астана',
    'Chevrolet Cobalt 2023', 'Седан', 'С пробегом', 'Без ПВ', 'Сложная / просрочки',
    mgr1Id, 'WhatsApp', 'Одобрение получено, авто выдано.',
    isoOffset(-10, 10, 0), isoOffset(-2, 18, 0)
  ).lastInsertRowid;

  const c6 = insertClient.run(
    'Серик Мухамеджанов', '+7 778 510 22 33', normalizePhone('+7 778 510 22 33'),
    '', '', 'serik_m01', 'Астана',
    'Kia Carnival 2021', 'Минивэн', 'С пробегом', 'Без ПВ', 'Сложная / просрочки',
    mgr2Id, 'Telegram', 'Не подошли условия ежемесячного платежа.',
    isoOffset(-8, 15, 20), isoOffset(-3, 17, 0)
  ).lastInsertRowid;

  const insertDeal = db.prepare(`
    INSERT INTO deals (
      title, client_id, car_brand, car_model, car_year, car_condition, body_type,
      price_kzt, down_payment_kzt, no_down_payment, credit_history_type,
      stage, outcome, loss_reason, assigned_manager_id, created_at, updated_at, closed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const d1 = insertDeal.run(
    'Hyundai Elantra — Азамат Болатов', c1, 'Hyundai', 'Elantra', 2022, 'С пробегом', 'Седан',
    11400000, 0, 1, 'Сложная КИ', 'viewing', 'open', '', mgr1Id, isoOffset(-4, 15, 0), isoOffset(-1, 16, 20), null
  ).lastInsertRowid;

  const d2 = insertDeal.run(
    'Toyota Alphard — Нурлан Сагынтаев', c2, 'Toyota', 'Alphard', 2020, 'С пробегом', 'Минивэн',
    19800000, 0, 1, 'Хорошая КИ', 'credit_application', 'open', '', mgr1Id, isoOffset(-3, 12, 0), isoOffset(0, 10, 15), null
  ).lastInsertRowid;

  const d3 = insertDeal.run(
    'Kia K5 — Айдос Жумабеков', c3, 'Kia', 'K5', 2023, 'Новый', 'Седан',
    15200000, 1500000, 0, 'Хорошая КИ', 'closing', 'open', '', mgr2Id, isoOffset(-5, 16, 30), isoOffset(-1, 12, 0), null
  ).lastInsertRowid;

  const d4 = insertDeal.run(
    'Hyundai Staria — Бауыржан Омаров', c4, 'Hyundai', 'Staria', 2024, 'Новый', 'Минивэн',
    22500000, 0, 1, 'Любая КИ', 'qualification', 'open', '', mgr2Id, isoOffset(-2, 14, 0), isoOffset(0, 9, 30), null
  ).lastInsertRowid;

  const d5 = insertDeal.run(
    'Chevrolet Cobalt — Мади Есенов', c5, 'Chevrolet', 'Cobalt', 2023, 'С пробегом', 'Седан',
    6900000, 0, 1, 'Сложная КИ', 'won', 'won', '', mgr1Id, isoOffset(-10, 11, 0), isoOffset(-2, 18, 0), isoOffset(-2, 18, 0)
  ).lastInsertRowid;

  const d6 = insertDeal.run(
    'Kia Carnival — Серик Мухамеджанов', c6, 'Kia', 'Carnival', 2021, 'С пробегом', 'Минивэн',
    18300000, 0, 1, 'Сложная КИ', 'lost', 'lost', 'Не устроил ежемесячный платёж', mgr2Id, isoOffset(-8, 16, 0), isoOffset(-3, 17, 0), isoOffset(-3, 17, 0)
  ).lastInsertRowid;

  const insertLead = db.prepare(`
    INSERT INTO leads (
      channel, external_id, contact_name, phone, phone_normalized, whatsapp, instagram_handle, telegram_username,
      car_interest, body_type, car_condition, down_payment_type, credit_history_note, message,
      status, client_id, duplicate_of_client_id, is_duplicate, assigned_manager_id, deal_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const l1 = insertLead.run(
    'Instagram', 'ig_dm_8821', 'Азамат Болатов', '+7 701 445 11 22', normalizePhone('+7 701 445 11 22'),
    '+7 701 445 11 22', 'azamat_astana01', '', 'Hyundai Elantra 2022', 'Седан', 'С пробегом', 'Без ПВ',
    'Есть старые закрытые просрочки', 'Здравствуйте! Видел белый седан с паркинга, реально без ПВ оформить?',
    'qualified', c1, null, 0, mgr1Id, d1, isoOffset(-4, 14, 10), isoOffset(-4, 15, 0)
  ).lastInsertRowid;

  // Active duplicate lead ready to demonstrate Merge workflow
  const lDup = insertLead.run(
    'WhatsApp', 'wa_msg_9914', 'Азамат (повторное обращение)', '87014451122', normalizePhone('87014451122'),
    '87014451122', '', '', 'Hyundai Elantra / Kia K5', 'Седан', 'С пробегом', 'Без ПВ',
    'Готов приехать сегодня на Акмешит 15а', 'Добрый день! Писал ранее в Instagram, хочу сегодня посмотреть белый седан и уточнить график.',
    'duplicate_pending', null, c1, 1, mgr1Id, null, isoOffset(0, 11, 5), isoOffset(0, 11, 5)
  ).lastInsertRowid;

  insertLead.run(
    'TikTok', 'tt_lead_402', 'Ернар Тлеуов', '+7 708 119 44 00', normalizePhone('+7 708 119 44 00'),
    '+7 708 119 44 00', '', '', 'Минивэн в наличии (Alphard / Staria)', 'Минивэн', 'Любой', 'Без ПВ',
    'Плохая КИ, без первоначального взноса', 'Здравствуйте! Увидел ролик в TikTok @dasavto01, какие минивэны сейчас есть без ПВ?',
    'new', null, null, 0, null, null, isoOffset(0, 11, 40), isoOffset(0, 11, 40)
  );

  insertLead.run(
    'Сайт', 'web_form_311', 'Айдос Жумабеков', '+7 705 901 44 55', normalizePhone('+7 705 901 44 55'),
    '+7 705 901 44 55', 'aidos_zh', '', 'Kia K5 2023', 'Седан', 'Новый', 'Есть ПВ',
    'Хорошая КИ', 'Оставьте расчёт по Kia K5, готов внести 1.5 млн тенге.',
    'qualified', c3, null, 0, mgr2Id, d3, isoOffset(-5, 16, 0), isoOffset(-5, 16, 30)
  );

  insertLead.run(
    'Telegram', 'tg_user_902', 'Диас Каримов', '+7 771 800 12 19', normalizePhone('+7 771 800 12 19'),
    '', '', 'dias_ast', 'Седан до 10 млн ₸', 'Седан', 'С пробегом', 'Без ПВ',
    'Нет кредитной истории', 'Добрый день, интересуют седаны в наличии на Акмешит 15а, первый кредит.',
    'new', null, null, 0, null, null, isoOffset(0, 10, 50), isoOffset(0, 10, 50)
  );

  const insertComm = db.prepare(`
    INSERT INTO communications (client_id, lead_id, deal_id, channel, direction, content, author_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertComm.run(c1, l1, d1, 'Instagram', 'inbound', 'Здравствуйте! Видел белый седан с паркинга, реально без ПВ оформить?', null, isoOffset(-4, 14, 10));
  insertComm.run(c1, l1, d1, 'Instagram', 'outbound', 'Добрый день, Азамат! Да, в DAS AVTO.KZ оформляем без ПВ и с любой КИ. Приглашаем на ул. Акмешит 15а, 3 этаж.', mgr1Id, isoOffset(-4, 14, 25));
  insertComm.run(c1, l1, d1, 'Телефон', 'outbound', 'Созвонились: клиент рассматривает Hyundai Elantra 2022, согласовали показ в салоне.', mgr1Id, isoOffset(-1, 16, 20));
  insertComm.run(c2, null, d2, 'TikTok', 'inbound', 'Нужен семейный минивэн без ПВ, ориентир Toyota Alphard.', null, isoOffset(-3, 11, 30));
  insertComm.run(c2, null, d2, 'WhatsApp', 'outbound', 'Отправили видеообзор и предварительный расчёт автокредита по Toyota Alphard.', mgr1Id, isoOffset(0, 10, 15));
  insertComm.run(c3, null, d3, 'Сайт', 'inbound', 'Оставьте расчёт по Kia K5, готов внести 1.5 млн тенге.', null, isoOffset(-5, 16, 0));
  insertComm.run(c5, null, d5, 'WhatsApp', 'system', 'Сделка успешно закрыта, автомобиль Chevrolet Cobalt выдан клиенту.', mgr1Id, isoOffset(-2, 18, 0));

  const insertTask = db.prepare(`
    INSERT INTO tasks (title, task_type, description, due_at, status, priority, client_id, deal_id, assigned_manager_id, created_by_id, completed_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  // Overdue tasks
  insertTask.run('Повторный звонок по одобрению банка (Toyota Alphard)', 'Автокредит', 'Уточнить решение второго банка-партнёра и сообщить сумму платежа.', isoOffset(-1, 14, 0), 'pending', 'high', c2, d2, mgr1Id, headId, null, isoOffset(-2, 10, 0));
  insertTask.run('Связаться с клиентом по графику осмотра', 'Звонок', 'Подтвердить время визита на ул. Акмешит 15а, 3 этаж.', isoOffset(-1, 17, 30), 'pending', 'high', c4, d4, mgr2Id, mgr2Id, null, isoOffset(-2, 12, 0));

  // Upcoming / today tasks
  insertTask.run('Показ Hyundai Elantra на крытом паркинге', 'Показ авто', 'Подготовить ключи и расчёт кредита без ПВ.', isoOffset(0, 18, 30), 'pending', 'high', c1, d1, mgr1Id, mgr1Id, null, isoOffset(0, 9, 0));
  insertTask.run('Подготовка договора выдачи Kia K5', 'Автокредит', 'Проверить документы перед подписанием.', isoOffset(1, 11, 0), 'pending', 'normal', c3, d3, mgr2Id, headId, null, isoOffset(-1, 12, 0));
  insertTask.run('Отправить подборку минивэнов без ПВ', 'Подборка', 'Отправить видеообзоры Hyundai Staria и Toyota Alphard в WhatsApp.', isoOffset(1, 15, 30), 'pending', 'normal', c4, d4, mgr2Id, mgr2Id, null, isoOffset(0, 9, 45));
  insertTask.run('Контрольный звонок перед заездом на оформление', 'Звонок', 'Напомнить взять удостоверение личности.', isoOffset(2, 12, 0), 'pending', 'normal', c3, d3, mgr2Id, mgr2Id, null, isoOffset(0, 10, 0));

  // Completed tasks
  insertTask.run('Первичный звонок и квалификация по КИ', 'Звонок', 'Уточнили бюджет и отсутствие ПВ.', isoOffset(-3, 13, 0), 'completed', 'normal', c1, d1, mgr1Id, mgr1Id, isoOffset(-3, 13, 20), isoOffset(-4, 15, 0));
  insertTask.run('Выдача автомобиля Chevrolet Cobalt', 'Показ авто', 'Подписан акт приёма-передачи, сделка завершена.', isoOffset(-2, 17, 0), 'completed', 'normal', c5, d5, mgr1Id, adminId, isoOffset(-2, 18, 0), isoOffset(-3, 10, 0));

  // Integrations
  const insertInt = db.prepare(`
    INSERT INTO integrations (provider, name, is_enabled, config_json, webhook_path, last_event_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  insertInt.run('whatsapp', 'WhatsApp Business Platform', 1, JSON.stringify({
    phone_number_id: '104829100452',
    business_account_id: '88392011420',
    access_token_enc: encryptSecret('EAAG_DEMO_WHATSAPP_TOKEN_9283'),
    verify_token: 'dasavto_wa_verify_2026',
    app_secret_enc: ''
  }), '/api/webhooks/whatsapp', isoOffset(0, 11, 5), now);

  insertInt.run('instagram', 'Instagram Messaging API (@dasavto_astana)', 1, JSON.stringify({
    instagram_account_id: 'dasavto_astana',
    page_id: '178414009283',
    access_token_enc: encryptSecret('IGQVJ_DEMO_INSTAGRAM_TOKEN_15A'),
    verify_token: 'dasavto_ig_verify_2026',
    app_secret_enc: ''
  }), '/api/webhooks/instagram', isoOffset(-4, 14, 10), now);

  insertInt.run('telegram', 'Telegram Bot API', 1, JSON.stringify({
    bot_username: '@dasavto_astana_bot',
    bot_token_enc: encryptSecret('7769999283:AAH_DEMO_TELEGRAM_BOT_TOKEN'),
    secret_token: 'dasavto_tg_secret_2026'
  }), '/api/webhooks/telegram', isoOffset(0, 10, 50), now);

  insertInt.run('website', 'Форма заявок сайта DAS AVTO.KZ', 1, JSON.stringify({
    api_key_enc: encryptSecret('dasavto_web_public_key_2026'),
    auto_assign_round_robin: true,
    allow_public_form: true
  }), '/api/public/website-lead', isoOffset(-5, 16, 0), now);

  // Initial notifications
  const insertNotif = db.prepare(`
    INSERT INTO notifications (user_id, type, title, body, entity_type, entity_id, is_read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 0, ?)
  `);

  insertNotif.run(null, 'duplicate_lead', 'Обнаружен возможный дубль клиента', 'Азамат повторно обратился через WhatsApp (87014451122). Совпадение с карточкой клиента Азамат Болатов.', 'lead', lDup, isoOffset(0, 11, 5));
  insertNotif.run(null, 'new_lead', 'Новая заявка с TikTok @dasavto01', 'Ернар Тлеуов интересуется минивэном без ПВ.', 'lead', 3, isoOffset(0, 11, 40));
  insertNotif.run(mgr1Id, 'overdue_task', 'Просроченная задача', 'Повторный звонок по одобрению банка (Toyota Alphard).', 'task', 1, isoOffset(0, 9, 0));

  db.prepare(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(adminId, 'system_init', 'system', null, 'Инициализация CRM базы данных DAS AVTO.KZ', now);
}

module.exports = { createDatabase, DEFAULT_DB_PATH };
