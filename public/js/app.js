import { api, escapeHtml, formatDateTime, SOCIAL_LINKS } from './api.js';
import { icon } from './icons.js';
import { renderDashboard, renderAnalytics } from './views/dashboard.js';
import { renderLeads } from './views/leads.js';
import { renderClients, renderClientDrawer } from './views/clients.js';
import { renderDeals, renderFunnel } from './views/deals.js';
import { renderTasks, renderCalendar } from './views/tasks.js';
import { renderEmployees, renderSettings } from './views/admin.js';

const NAV_ITEMS = [
  { key: 'dashboard', label: 'Главная', icon: 'home' },
  { key: 'leads', label: 'Заявки', icon: 'inbox' },
  { key: 'clients', label: 'Клиенты', icon: 'users' },
  { key: 'deals', label: 'Сделки', icon: 'briefcase' },
  { key: 'funnel', label: 'Воронка продаж', icon: 'funnel' },
  { key: 'tasks', label: 'Задачи', icon: 'checkSquare' },
  { key: 'calendar', label: 'Календарь', icon: 'calendar' },
  { key: 'employees', label: 'Сотрудники', icon: 'shield' },
  { key: 'analytics', label: 'Аналитика', icon: 'chart' },
  { key: 'settings', label: 'Настройки и интеграции', icon: 'settings' }
];

const ROLE_TEXT = {
  admin: 'Администратор',
  head: 'Руководитель',
  manager: 'Менеджер',
  employee: 'Сотрудник'
};

const appEl = document.getElementById('app');
const drawerRoot = document.getElementById('drawer-root');
const modalRoot = document.getElementById('modal-root');
const toastRoot = document.getElementById('toast-root');

const ctx = {
  user: null,
  route: 'dashboard',
  state: {},
  notifications: [],
  unreadCount: 0,
  notifOpen: false,
  mobileMenuOpen: false,

  toast(msg, isError = false) {
    const el = document.createElement('div');
    el.className = `toast ${isError ? 'error' : ''}`;
    el.textContent = msg;
    toastRoot.appendChild(el);
    setTimeout(() => el.remove(), 3600);
  },

  navigate(route) {
    this.route = route;
    this.mobileMenuOpen = false;
    this.notifOpen = false;
    this.refresh();
  },

  openModal(title, bodyHtml, onMount) {
    modalRoot.innerHTML = `
      <div class="overlay center" id="crm-modal-overlay">
        <div class="modal" role="dialog" aria-modal="true">
          <div class="modal-head">
            <h3 style="margin: 0; font-size: 17px;">${escapeHtml(title)}</h3>
            <button class="btn btn-ghost btn-sm" id="crm-modal-close">${icon('close', 16)}</button>
          </div>
          <div class="modal-body">${bodyHtml}</div>
        </div>
      </div>
    `;
    modalRoot.querySelector('#crm-modal-close').addEventListener('click', () => this.closeModal());
    modalRoot.querySelector('#crm-modal-overlay').addEventListener('click', (e) => {
      if (e.target.id === 'crm-modal-overlay') this.closeModal();
    });
    if (onMount) onMount(modalRoot.querySelector('.modal'));
  },

  closeModal() {
    modalRoot.innerHTML = '';
  },

  async openClientDrawer(clientId) {
    try {
      await renderClientDrawer(clientId, drawerRoot, this);
    } catch (err) {
      this.toast(err.message, true);
    }
  },

  async openNewLeadModal() {
    const { employees } = await api('/api/employees');
    this.openModal('Новая заявка (с проверкой дубликатов)', `
      <form id="new-lead-form">
        <div class="grid-2">
          <div class="field">
            <label>Канал обращения</label>
            <select name="channel" class="select">
              <option value="Instagram">Instagram (@dasavto_astana)</option>
              <option value="TikTok">TikTok (@dasavto01)</option>
              <option value="WhatsApp">WhatsApp</option>
              <option value="Telegram">Telegram</option>
              <option value="Телефон">Телефон (8776-9999-283)</option>
              <option value="Сайт">Сайт</option>
            </select>
          </div>
          <div class="field">
            <label>Имя клиента</label>
            <input name="contact_name" class="input" required placeholder="Например: Арман">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>Телефон</label>
            <input name="phone" class="input" placeholder="+7 776 000 00 00">
          </div>
          <div class="field">
            <label>Instagram / Telegram</label>
            <input name="instagram_handle" class="input" placeholder="@username (необязательно)">
          </div>
        </div>
        <div class="grid-3">
          <div class="field">
            <label>Интересующее авто</label>
            <input name="car_interest" class="input" placeholder="Hyundai Elantra">
          </div>
          <div class="field">
            <label>Кузов</label>
            <select name="body_type" class="select">
              <option value="Седан">Седан</option>
              <option value="Минивэн">Минивэн</option>
              <option value="Кроссовер">Кроссовер</option>
            </select>
          </div>
          <div class="field">
            <label>Условия ПВ</label>
            <select name="down_payment_type" class="select">
              <option value="Без ПВ">Без ПВ</option>
              <option value="Есть ПВ">Есть ПВ</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label>Ответственный менеджер</label>
          <select name="assigned_manager_id" class="select" ${this.user.role === 'manager' ? 'disabled' : ''}>
            <option value="">Не назначен</option>
            ${employees.filter((e) => e.is_active).map((e) =>
              `<option value="${e.id}" ${e.id === this.user.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`
            ).join('')}
          </select>
        </div>
        <div class="field">
          <label>Текст обращения</label>
          <textarea name="message" class="textarea" placeholder="Детали запроса клиента..."></textarea>
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-ghost" id="cancel-nl">Отмена</button>
          <button type="submit" class="btn btn-primary">Сохранить заявку</button>
        </div>
      </form>
    `, (modalEl) => {
      modalEl.querySelector('#cancel-nl').addEventListener('click', () => this.closeModal());
      modalEl.querySelector('#new-lead-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(e.target).entries());
        const res = await api('/api/leads', { method: 'POST', body });
        this.closeModal();
        if (res.lead.is_duplicate) {
          this.toast('Обнаружен дубль клиента! Предложено объединение карточек.');
        } else {
          this.toast('Заявка создана и привязана к карточке клиента');
        }
        this.navigate('leads');
      });
    });
  },

  async openNewDealModal(prefill = {}) {
    const [{ clients }, { employees }] = await Promise.all([
      api('/api/clients'),
      api('/api/employees')
    ]);
    this.openModal('Новая сделка', `
      <form id="new-deal-form">
        <div class="field">
          <label>Клиент</label>
          <select name="client_id" class="select" required>
            ${clients.map((c) => `<option value="${c.id}" ${Number(prefill.client_id) === c.id ? 'selected' : ''}>${escapeHtml(c.full_name)} (${escapeHtml(c.phone || '—')})</option>`).join('')}
          </select>
        </div>
        <div class="grid-3">
          <div class="field">
            <label>Марка</label>
            <input name="car_brand" class="input" required placeholder="Kia">
          </div>
          <div class="field">
            <label>Модель</label>
            <input name="car_model" class="input" required placeholder="K5">
          </div>
          <div class="field">
            <label>Год</label>
            <input name="car_year" type="number" class="input" value="2022">
          </div>
        </div>
        <div class="grid-3">
          <div class="field">
            <label>Кузов</label>
            <select name="body_type" class="select">
              <option value="Седан">Седан</option>
              <option value="Минивэн">Минивэн</option>
              <option value="Кроссовер">Кроссовер</option>
            </select>
          </div>
          <div class="field">
            <label>Состояние</label>
            <select name="car_condition" class="select">
              <option value="С пробегом">С пробегом</option>
              <option value="Новый">Новый</option>
            </select>
          </div>
          <div class="field">
            <label>Цена (₸)</label>
            <input name="price_kzt" type="number" class="input" value="12500000" required>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>Первоначальный взнос</label>
            <select name="no_down_payment" class="select">
              <option value="1">Без ПВ (0 ₸)</option>
              <option value="0">С первоначальным взносом</option>
            </select>
          </div>
          <div class="field">
            <label>Ответственный менеджер</label>
            <select name="assigned_manager_id" class="select" ${this.user.role === 'manager' ? 'disabled' : ''}>
              ${employees.filter((e) => e.is_active).map((e) => `<option value="${e.id}" ${e.id === this.user.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-ghost" id="cancel-nd">Отмена</button>
          <button type="submit" class="btn btn-primary">Создать сделку</button>
        </div>
      </form>
    `, (modalEl) => {
      modalEl.querySelector('#cancel-nd').addEventListener('click', () => this.closeModal());
      modalEl.querySelector('#new-deal-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(e.target).entries());
        body.no_down_payment = body.no_down_payment === '1';
        await api('/api/deals', { method: 'POST', body });
        this.closeModal();
        this.toast('Сделка добавлена');
        this.refresh();
      });
    });
  },

  async openNewTaskModal(prefill = {}) {
    const [{ clients }, { employees }] = await Promise.all([
      api('/api/clients'),
      api('/api/employees')
    ]);
    const now = new Date();
    now.setHours(now.getHours() + 2, 0, 0, 0);
    const pad = (n) => String(n).padStart(2, '0');
    const defaultDue = prefill.due_at || `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:00`;

    this.openModal('Новая задача / Напоминание', `
      <form id="new-task-form">
        <div class="field">
          <label>Название задачи</label>
          <input name="title" class="input" required placeholder="Например: Позвонить клиенту по одобрению кредита">
        </div>
        <div class="grid-3">
          <div class="field">
            <label>Тип задачи</label>
            <select name="task_type" class="select">
              <option value="Звонок">Звонок</option>
              <option value="Показ авто">Показ авто (Акмешит 15а)</option>
              <option value="Подборка">Отправить подборку</option>
              <option value="Автокредит">Заявка на автокредит</option>
              <option value="Напоминание">Напоминание</option>
            </select>
          </div>
          <div class="field">
            <label>Дата и время</label>
            <input name="due_at" type="datetime-local" class="input" value="${escapeHtml(defaultDue)}" required>
          </div>
          <div class="field">
            <label>Приоритет</label>
            <select name="priority" class="select">
              <option value="normal">Обычный</option>
              <option value="high">Высокий</option>
            </select>
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>Клиент</label>
            <select name="client_id" class="select">
              <option value="">Без привязки</option>
              ${clients.map((c) => `<option value="${c.id}" ${Number(prefill.client_id) === c.id ? 'selected' : ''}>${escapeHtml(c.full_name)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Ответственный</label>
            <select name="assigned_manager_id" class="select" ${this.user.role === 'manager' ? 'disabled' : ''}>
              ${employees.filter((e) => e.is_active).map((e) => `<option value="${e.id}" ${e.id === this.user.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="field">
          <label>Комментарий</label>
          <textarea name="description" class="textarea" style="min-height: 60px;"></textarea>
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-ghost" id="cancel-nt">Отмена</button>
          <button type="submit" class="btn btn-primary">Поставить задачу</button>
        </div>
      </form>
    `, (modalEl) => {
      modalEl.querySelector('#cancel-nt').addEventListener('click', () => this.closeModal());
      modalEl.querySelector('#new-task-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(e.target).entries());
        await api('/api/tasks', { method: 'POST', body });
        this.closeModal();
        this.toast('Задача поставлена');
        this.refresh();
      });
    });
  },

  async loadNotifications() {
    if (!this.user) return;
    try {
      const data = await api('/api/notifications');
      this.notifications = data.notifications || [];
      this.unreadCount = data.unread_count || 0;
      const badge = document.getElementById('notif-badge');
      if (badge) {
        badge.textContent = String(this.unreadCount);
        badge.classList.toggle('hidden', this.unreadCount === 0);
      }
    } catch {
      // ignore transient poll errors
    }
  },

  async refresh() {
    if (!this.user) {
      renderLogin();
      return;
    }
    await this.loadNotifications();
    renderShell();
    const contentEl = document.getElementById('page-content');
    if (!contentEl) return;
    contentEl.innerHTML = '<div class="card">Загрузка данных...</div>';

    try {
      if (this.route === 'dashboard') await renderDashboard(contentEl, this);
      else if (this.route === 'leads') await renderLeads(contentEl, this);
      else if (this.route === 'clients') await renderClients(contentEl, this);
      else if (this.route === 'deals') await renderDeals(contentEl, this);
      else if (this.route === 'funnel') await renderFunnel(contentEl, this);
      else if (this.route === 'tasks') await renderTasks(contentEl, this);
      else if (this.route === 'calendar') await renderCalendar(contentEl, this);
      else if (this.route === 'employees') await renderEmployees(contentEl, this);
      else if (this.route === 'analytics') await renderAnalytics(contentEl, this);
      else if (this.route === 'settings') await renderSettings(contentEl, this);
    } catch (err) {
      contentEl.innerHTML = `<div class="card"><strong>Ошибка:</strong> ${escapeHtml(err.message)}</div>`;
    }
  }
};

function renderLogin() {
  appEl.innerHTML = `
    <div class="login-shell">
      <section class="login-hero">
        <div class="brand-mark">
          <div class="brand-box">DA</div>
          <span>DAS AVTO.KZ // AUTOMOTIVE SOLUTIONS</span>
        </div>
        <div>
          <div class="eyebrow" style="margin-bottom: 12px;">Астана • ул. Акмешит 15а, 3 этаж • Тел: 8776-9999-283</div>
          <h1 class="login-title">CRM СИСТЕМА АВТОСАЛОНА</h1>
          <p class="login-subtitle">Единое окно для заявок из Instagram, TikTok, WhatsApp, Telegram и сайта. Ведение сделок без ПВ и с любой кредитной историей.</p>
        </div>
        <div>
          <div class="login-meta-grid">
            <div>
              <div class="eyebrow">WhatsApp</div>
              <div style="font-weight: 700; margin-top: 4px;">
                <a class="social-link" href="${SOCIAL_LINKS.whatsapp}" target="_blank" rel="noopener noreferrer">${SOCIAL_LINKS.whatsappDisplay}</a>
              </div>
            </div>
            <div>
              <div class="eyebrow">Instagram</div>
              <div style="font-weight: 700; margin-top: 4px;">
                <a class="social-link" href="${SOCIAL_LINKS.instagram}" target="_blank" rel="noopener noreferrer">@dasavto_astana</a>
              </div>
            </div>
            <div>
              <div class="eyebrow">TikTok</div>
              <div style="font-weight: 700; margin-top: 4px;">
                <a class="social-link" href="${SOCIAL_LINKS.tiktok}" target="_blank" rel="noopener noreferrer">@dasavto01</a>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section class="login-panel">
        <div class="login-card">
          <div class="mobile-brand-banner">
            <div class="brand-mark">
              <div class="brand-box">DA</div>
              <div>
                <div>DAS AVTO.KZ</div>
                <div style="font-size: 11px; color: var(--text-muted); font-weight: 400; text-transform: none; letter-spacing: 0;">г. Астана, ул. Акмешит 15а, 3 этаж</div>
              </div>
            </div>
            <div class="social-btn-row" style="margin-top: 12px;">
              <a class="btn btn-primary btn-sm" href="${SOCIAL_LINKS.whatsapp}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
              <a class="btn btn-secondary btn-sm" href="${SOCIAL_LINKS.instagram}" target="_blank" rel="noopener noreferrer">Instagram</a>
              <a class="btn btn-secondary btn-sm" href="${SOCIAL_LINKS.tiktok}" target="_blank" rel="noopener noreferrer">TikTok</a>
            </div>
          </div>
          <div class="eyebrow" style="margin-bottom: 6px;">Авторизация сотрудников</div>
          <h2 class="page-title" style="margin-bottom: 20px;">Вход в DAS AVTO CRM</h2>
          <form id="login-form">
            <div class="field">
              <label for="login-email">Email</label>
              <input id="login-email" name="email" type="email" class="input" required placeholder="admin@dasavto.kz">
            </div>
            <div class="field">
              <label for="login-pass">Пароль</label>
              <input id="login-pass" name="password" type="password" class="input" required placeholder="••••••••">
            </div>
            <div id="login-error" style="color: #FFFFFF; font-size: 13px; margin-bottom: 12px;" class="hidden"></div>
            <button type="submit" class="btn btn-primary" style="width: 100%; padding: 11px;">Войти в систему</button>
          </form>

          <div class="demo-accounts">
            <div class="eyebrow">Быстрый выбор роли для проверки</div>
            <div class="demo-chip-list">
              <button type="button" class="demo-chip" data-fill-email="admin@dasavto.kz" data-fill-pass="Admin123!">
                <div><strong>Ерлан Сериков</strong><div style="font-size: 11px; color: var(--text-muted);">admin@dasavto.kz</div></div>
                <span class="pill pill-solid">Администратор</span>
              </button>
              <button type="button" class="demo-chip" data-fill-email="head@dasavto.kz" data-fill-pass="Head123!">
                <div><strong>Данияр Кенжебаев</strong><div style="font-size: 11px; color: var(--text-muted);">head@dasavto.kz</div></div>
                <span class="pill">Руководитель</span>
              </button>
              <button type="button" class="demo-chip" data-fill-email="adilet@dasavto.kz" data-fill-pass="Manager123!">
                <div><strong>Адилет Нурланов</strong><div style="font-size: 11px; color: var(--text-muted);">adilet@dasavto.kz</div></div>
                <span class="pill">Менеджер</span>
              </button>
            </div>
            <div style="margin-top: 16px; text-align: center;">
              <a href="/apply" class="link-btn" style="font-size: 12px;">Открыть публичную форму заявки сайта</a>
            </div>
          </div>
        </div>
      </section>
    </div>
  `;

  document.querySelectorAll('[data-fill-email]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('login-email').value = btn.dataset.fillEmail;
      document.getElementById('login-pass').value = btn.dataset.fillPass;
    });
  });

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    errEl.classList.add('hidden');
    const body = Object.fromEntries(new FormData(e.target).entries());
    try {
      const res = await api('/api/auth/login', { method: 'POST', body });
      ctx.user = res.user;
      ctx.route = 'dashboard';
      ctx.refresh();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
    }
  });
}

function renderShell() {
  appEl.innerHTML = `
    <div class="app-shell">
      <div class="sidebar-backdrop ${ctx.mobileMenuOpen ? 'open' : ''}" id="sidebar-backdrop"></div>
      <aside class="sidebar ${ctx.mobileMenuOpen ? 'open' : ''}" id="sidebar">
        <div class="sidebar-header">
          <div>
            <div class="brand-mark">
              <div class="brand-box">DA</div>
              <span>DAS AVTO.KZ</span>
            </div>
            <div class="sidebar-sub">Астана • Акмешит 15а</div>
          </div>
          <button class="btn btn-ghost btn-sm mobile-menu-btn" id="close-mobile-menu" aria-label="Закрыть меню">${icon('close', 16)}</button>
        </div>

        <nav class="sidebar-nav">
          ${NAV_ITEMS.map((item) => `
            <button class="nav-item ${ctx.route === item.key ? 'active' : ''}" data-route="${item.key}">
              ${icon(item.icon, 16)}
              <span>${escapeHtml(item.label)}</span>
            </button>
          `).join('')}
        </nav>

        <div class="sidebar-social-row">
          <a class="pill" href="${SOCIAL_LINKS.whatsapp}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
          <a class="pill" href="${SOCIAL_LINKS.instagram}" target="_blank" rel="noopener noreferrer">Instagram</a>
          <a class="pill" href="${SOCIAL_LINKS.tiktok}" target="_blank" rel="noopener noreferrer">TikTok</a>
        </div>

        <div class="sidebar-footer">
          <div style="font-weight: 700; font-size: 13px;">${escapeHtml(ctx.user.name)}</div>
          <div style="display: flex; justify-content: space-between; align-items: center; margin-top: 4px;">
            <span class="pill">${escapeHtml(ROLE_TEXT[ctx.user.role] || ctx.user.role)}</span>
            <button class="link-btn" id="logout-btn" style="font-size: 12px; color: var(--text-secondary);">Выйти</button>
          </div>
        </div>
      </aside>

      <div class="main-area">
        <header class="topbar">
          <div class="topbar-left">
            <button class="mobile-menu-btn" id="open-mobile-menu" aria-label="Открыть меню">${icon('menu', 18)}</button>
            <div class="topbar-brand-info">
              <span class="topbar-company">DAS AVTO.KZ •</span>
              <a class="social-link" href="${SOCIAL_LINKS.whatsapp}" target="_blank" rel="noopener noreferrer">WhatsApp: ${SOCIAL_LINKS.whatsappDisplay}</a>
            </div>
          </div>

          <div class="topbar-actions">
            <a class="btn btn-ghost btn-sm topbar-social-btn" href="${SOCIAL_LINKS.instagram}" target="_blank" rel="noopener noreferrer">Instagram</a>
            <a class="btn btn-ghost btn-sm topbar-social-btn" href="${SOCIAL_LINKS.tiktok}" target="_blank" rel="noopener noreferrer">TikTok</a>
            <div class="notif-wrapper">
              <button class="btn btn-secondary btn-sm" id="notif-toggle-btn">
                ${icon('bell', 15)}
                <span class="notif-label">Уведомления</span>
                <span id="notif-badge" class="pill pill-solid ${ctx.unreadCount ? '' : 'hidden'}" style="padding: 0 6px;">${ctx.unreadCount}</span>
              </button>
              <div id="notif-popover" class="notif-popover ${ctx.notifOpen ? '' : 'hidden'}">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
                  <strong>Уведомления</strong>
                  <button class="link-btn" id="notif-read-all" style="font-size: 11px;">Прочитать все</button>
                </div>
                <div style="display: flex; flex-direction: column; gap: 8px;">
                  ${ctx.notifications.length === 0 ? '<div style="font-size: 12px; color: var(--text-muted);">Нет уведомлений</div>' : ctx.notifications.map((n) => `
                    <div class="timeline-item" style="padding: 9px; ${n.is_read ? 'opacity: 0.55;' : 'border-color: var(--border-strong);'}">
                      <div style="font-weight: 700; font-size: 12px;">${escapeHtml(n.title)}</div>
                      <div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">${escapeHtml(n.body)}</div>
                      <div style="font-size: 10px; color: var(--text-muted); margin-top: 4px;">${formatDateTime(n.created_at)}</div>
                    </div>
                  `).join('')}
                </div>
              </div>
            </div>
          </div>
        </header>

        <main class="page-content" id="page-content"></main>
      </div>
    </div>
  `;

  document.querySelectorAll('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.navigate(btn.dataset.route));
  });

  const toggleMobileMenu = (open) => {
    ctx.mobileMenuOpen = open;
    document.getElementById('sidebar')?.classList.toggle('open', open);
    document.getElementById('sidebar-backdrop')?.classList.toggle('open', open);
  };

  document.getElementById('open-mobile-menu')?.addEventListener('click', () => toggleMobileMenu(true));
  document.getElementById('close-mobile-menu')?.addEventListener('click', () => toggleMobileMenu(false));
  document.getElementById('sidebar-backdrop')?.addEventListener('click', () => toggleMobileMenu(false));

  document.getElementById('logout-btn').addEventListener('click', async () => {
    await api('/api/auth/logout', { method: 'POST' });
    ctx.user = null;
    drawerRoot.innerHTML = '';
    modalRoot.innerHTML = '';
    ctx.refresh();
  });

  document.getElementById('notif-toggle-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    ctx.notifOpen = !ctx.notifOpen;
    document.getElementById('notif-popover').classList.toggle('hidden', !ctx.notifOpen);
  });

  document.getElementById('notif-read-all')?.addEventListener('click', async () => {
    await api('/api/notifications/read-all', { method: 'POST' });
    ctx.notifOpen = false;
    ctx.refresh();
  });
}

// Bootstrap
async function bootstrap() {
  try {
    const res = await api('/api/auth/me');
    ctx.user = res.user;
  } catch {
    ctx.user = null;
  }
  await ctx.refresh();
  setInterval(() => ctx.loadNotifications(), 20000);
}

bootstrap();
