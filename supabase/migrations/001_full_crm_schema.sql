-- Полная схема CRM DAS AVTO.KZ для Supabase PostgreSQL
-- Идемпотентная миграция: безопасна при повторном запуске, не удаляет существующие данные.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Роли (расширяемая модель)
CREATE TABLE IF NOT EXISTS public.roles (
  id BIGSERIAL PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_system BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.roles (code, label, description, is_system)
VALUES
  ('admin', 'Администратор', 'Полный доступ ко всей CRM, сотрудникам, настройкам и интеграциям.', true),
  ('head', 'Руководитель', 'Просмотр своей команды, клиентов, сделок, задач и показателей эффективности.', true),
  ('manager', 'Менеджер', 'Обработка закреплённых заявок, клиентов, сделок и задач.', true),
  ('employee', 'Сотрудник', 'Доступ только к разрешённым функциям CRM.', true)
ON CONFLICT (code) DO NOTHING;

-- 2. Сотрудники
CREATE TABLE IF NOT EXISTS public.employees (
  id BIGSERIAL PRIMARY KEY,
  uuid UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT NOT NULL DEFAULT '',
  position TEXT NOT NULL DEFAULT '',
  department TEXT NOT NULL DEFAULT '',
  supervisor_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  role TEXT NOT NULL REFERENCES public.roles(code) DEFAULT 'manager',
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  can_view_unassigned BOOLEAN NOT NULL DEFAULT true,
  can_merge_duplicates BOOLEAN NOT NULL DEFAULT true,
  can_export BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Клиенты
CREATE TABLE IF NOT EXISTS public.clients (
  id BIGSERIAL PRIMARY KEY,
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
  assigned_manager_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  source_channel TEXT NOT NULL DEFAULT 'Instagram',
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  deleted_by_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_clients_phone_norm ON public.clients(phone_normalized);
CREATE INDEX IF NOT EXISTS idx_clients_ig ON public.clients(instagram_handle);
CREATE INDEX IF NOT EXISTS idx_clients_tg ON public.clients(telegram_username);
CREATE INDEX IF NOT EXISTS idx_clients_deleted_at ON public.clients(deleted_at);

-- 4. Сделки
CREATE TABLE IF NOT EXISTS public.deals (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  client_id BIGINT NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  lead_id BIGINT,
  car_brand TEXT NOT NULL DEFAULT '',
  car_model TEXT NOT NULL DEFAULT '',
  car_year INT,
  car_condition TEXT NOT NULL DEFAULT 'С пробегом',
  body_type TEXT NOT NULL DEFAULT 'Седан',
  price_kzt BIGINT NOT NULL DEFAULT 0,
  down_payment_kzt BIGINT NOT NULL DEFAULT 0,
  no_down_payment BOOLEAN NOT NULL DEFAULT true,
  credit_history_type TEXT NOT NULL DEFAULT 'Любая КИ',
  stage TEXT NOT NULL DEFAULT 'new_lead' CHECK (
    stage IN ('new_lead', 'qualification', 'viewing', 'credit_application', 'closing', 'won', 'lost')
  ),
  outcome TEXT NOT NULL DEFAULT 'open' CHECK (outcome IN ('open', 'won', 'lost')),
  loss_reason TEXT NOT NULL DEFAULT '',
  assigned_manager_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  closed_at TIMESTAMPTZ
);

-- 5. Заявки
CREATE TABLE IF NOT EXISTS public.leads (
  id BIGSERIAL PRIMARY KEY,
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
  client_id BIGINT REFERENCES public.clients(id) ON DELETE SET NULL,
  duplicate_of_client_id BIGINT REFERENCES public.clients(id) ON DELETE SET NULL,
  is_duplicate BOOLEAN NOT NULL DEFAULT false,
  assigned_manager_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  assigned_head_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  accepted_by_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ,
  deal_id BIGINT REFERENCES public.deals(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  deleted_by_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_leads_external_id ON public.leads(external_id);
CREATE INDEX IF NOT EXISTS idx_leads_deleted_at ON public.leads(deleted_at);

-- 6. История переназначений заявок
CREATE TABLE IF NOT EXISTS public.lead_assignment_history (
  id BIGSERIAL PRIMARY KEY,
  lead_id BIGINT NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  from_manager_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  to_manager_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  assigned_head_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  assigned_by_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lead_assign_hist_lead ON public.lead_assignment_history(lead_id);

-- 7. Коммуникации
CREATE TABLE IF NOT EXISTS public.communications (
  id BIGSERIAL PRIMARY KEY,
  client_id BIGINT NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  lead_id BIGINT REFERENCES public.leads(id) ON DELETE SET NULL,
  deal_id BIGINT REFERENCES public.deals(id) ON DELETE SET NULL,
  channel TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound', 'system')),
  content TEXT NOT NULL,
  author_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. Задачи
CREATE TABLE IF NOT EXISTS public.tasks (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  task_type TEXT NOT NULL DEFAULT 'Звонок',
  description TEXT NOT NULL DEFAULT '',
  due_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('high', 'normal')),
  client_id BIGINT REFERENCES public.clients(id) ON DELETE CASCADE,
  deal_id BIGINT REFERENCES public.deals(id) ON DELETE SET NULL,
  assigned_manager_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  created_by_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. Интеграции
CREATE TABLE IF NOT EXISTS public.integrations (
  id BIGSERIAL PRIMARY KEY,
  provider TEXT NOT NULL UNIQUE CHECK (provider IN ('whatsapp', 'instagram', 'telegram', 'website')),
  name TEXT NOT NULL,
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  config_json TEXT NOT NULL DEFAULT '{}',
  webhook_path TEXT NOT NULL,
  last_event_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Уведомления
CREATE TABLE IF NOT EXISTS public.notifications (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES public.employees(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  entity_type TEXT NOT NULL DEFAULT '',
  entity_id BIGINT,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. Аудит-лог
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT REFERENCES public.employees(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id BIGINT,
  details TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Включаем RLS на всех таблицах (доступ только с сервера через SUPABASE_SERVICE_ROLE_KEY)
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deals ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lead_assignment_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.communications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
