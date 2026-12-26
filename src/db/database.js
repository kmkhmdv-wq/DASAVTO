const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword, normalizePhone } = require('../utils/crypto');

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
  migrateSchema(db);
  seedIfEmpty(db);
  return db;
}

function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      label TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      uuid TEXT UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      phone TEXT NOT NULL DEFAULT '',
      position TEXT NOT NULL DEFAULT '',
      department TEXT NOT NULL DEFAULT '',
      supervisor_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      role TEXT NOT NULL,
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
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_id INTEGER REFERENCES employees(id) ON DELETE SET NULL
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
      assigned_head_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      accepted_by_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      assigned_at TEXT,
      deal_id INTEGER REFERENCES deals(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      deleted_by_id INTEGER REFERENCES employees(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS lead_assignment_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
      from_manager_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      to_manager_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      assigned_head_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      assigned_by_id INTEGER REFERENCES employees(id) ON DELETE SET NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_lead_assign_hist_lead ON lead_assignment_history(lead_id);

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

function hasColumn(db, table, column) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  return cols.some((c) => c.name === column);
}

function migrateSchema(db) {
  if (!hasColumn(db, 'employees', 'uuid')) {
    db.exec('ALTER TABLE employees ADD COLUMN uuid TEXT;');
  }
  if (!hasColumn(db, 'employees', 'position')) {
    db.exec("ALTER TABLE employees ADD COLUMN position TEXT NOT NULL DEFAULT '';");
  }
  if (!hasColumn(db, 'employees', 'department')) {
    db.exec("ALTER TABLE employees ADD COLUMN department TEXT NOT NULL DEFAULT '';");
  }
  if (!hasColumn(db, 'employees', 'supervisor_id')) {
    db.exec('ALTER TABLE employees ADD COLUMN supervisor_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;');
  }
  const missingUuid = db.prepare("SELECT id FROM employees WHERE uuid IS NULL OR uuid = ''").all();
  const updateUuid = db.prepare('UPDATE employees SET uuid = ? WHERE id = ?');
  for (const row of missingUuid) {
    updateUuid.run(crypto.randomUUID(), row.id);
  }

  if (!hasColumn(db, 'leads', 'assigned_head_id')) {
    db.exec('ALTER TABLE leads ADD COLUMN assigned_head_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;');
  }
  if (!hasColumn(db, 'leads', 'accepted_by_id')) {
    db.exec('ALTER TABLE leads ADD COLUMN accepted_by_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;');
  }
  if (!hasColumn(db, 'leads', 'assigned_at')) {
    db.exec('ALTER TABLE leads ADD COLUMN assigned_at TEXT;');
  }
  if (!hasColumn(db, 'leads', 'deleted_at')) {
    db.exec('ALTER TABLE leads ADD COLUMN deleted_at TEXT;');
  }
  if (!hasColumn(db, 'leads', 'deleted_by_id')) {
    db.exec('ALTER TABLE leads ADD COLUMN deleted_by_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;');
  }
  if (!hasColumn(db, 'clients', 'deleted_at')) {
    db.exec('ALTER TABLE clients ADD COLUMN deleted_at TEXT;');
  }
  if (!hasColumn(db, 'clients', 'deleted_by_id')) {
    db.exec('ALTER TABLE clients ADD COLUMN deleted_by_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;');
  }
}

function seedRoles(db, now) {
  const insertRole = db.prepare(`
    INSERT OR IGNORE INTO roles (code, label, description, is_system, created_at)
    VALUES (?, ?, ?, 1, ?)
  `);
  insertRole.run('admin', 'Администратор', 'Полный доступ ко всей CRM, сотрудникам, настройкам и интеграциям.', now);
  insertRole.run('head', 'Руководитель', 'Управление своей командой, клиентами, сделками, задачами и показателями.', now);
  insertRole.run('manager', 'Менеджер', 'Обработка закреплённых заявок, клиентов, сделок и задач.', now);
  insertRole.run('employee', 'Сотрудник', 'Доступ только к разрешённым функциям CRM.', now);
}

function seedIfEmpty(db) {
  const now = isoOffset(0, 12, 0);
  seedRoles(db, now);

  // Create blank integration rows if missing (no fake/demo tokens)
  const intCount = db.prepare('SELECT COUNT(*) AS cnt FROM integrations').get().cnt;
  if (intCount === 0) {
    const insertInt = db.prepare(`
      INSERT INTO integrations (provider, name, is_enabled, config_json, webhook_path, last_event_at, updated_at)
      VALUES (?, ?, 0, ?, ?, NULL, ?)
    `);
    insertInt.run('whatsapp', 'WhatsApp Business Platform', JSON.stringify({
      phone_number_id: '', business_account_id: '', access_token_enc: '', verify_token: '', app_secret_enc: ''
    }), '/api/webhooks/whatsapp', now);
    insertInt.run('instagram', 'Instagram Messaging API (@dasavto_astana)', JSON.stringify({
      instagram_account_id: 'dasavto_astana', page_id: '', access_token_enc: '', verify_token: '', app_secret_enc: ''
    }), '/api/webhooks/instagram', now);
    insertInt.run('telegram', 'Telegram Bot API', JSON.stringify({
      bot_username: '', bot_token_enc: '', secret_token: ''
    }), '/api/webhooks/telegram', now);
    insertInt.run('website', 'Форма заявок сайта DAS AVTO.KZ', JSON.stringify({
      api_key_enc: '', auto_assign_round_robin: true, allow_public_form: true
    }), '/api/public/website-lead', now);
    db.prepare("UPDATE integrations SET is_enabled = 1 WHERE provider = 'website'").run();
  }

  // Only bootstrap a single administrator account if database has no employees at all
  const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM employees').get();
  if (countRow.cnt > 0) return;

  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@dasavto.kz').trim().toLowerCase();
  const adminPassword = (process.env.ADMIN_PASSWORD || '').trim();
  const adminName = (process.env.ADMIN_NAME || 'Администратор').trim();
  if (!adminPassword) {
    throw new Error('Отсутствует обязательная переменная окружения ADMIN_PASSWORD для создания первого администратора');
  }

  const adminId = db.prepare(`
    INSERT INTO employees (uuid, name, email, phone, position, department, supervisor_id, role, password_hash, is_active, can_view_unassigned, can_merge_duplicates, can_export, created_at)
    VALUES (?, ?, ?, '', 'Администратор CRM', 'Руководство', NULL, 'admin', ?, 1, 1, 1, 1, ?)
  `).run(crypto.randomUUID(), adminName, adminEmail, hashPassword(adminPassword), now).lastInsertRowid;

  db.prepare(`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(adminId, 'system_init', 'system', null, 'Чистая инициализация production базы данных DAS AVTO.KZ (без тестовых данных)', now);
}

module.exports = { createDatabase, DEFAULT_DB_PATH };
