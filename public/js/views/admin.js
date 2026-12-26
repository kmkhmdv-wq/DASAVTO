import { api, escapeHtml, formatDateTime } from '../api.js';
import { icon } from '../icons.js';

const ROLE_LABELS = {
  admin: 'Администратор',
  head: 'Руководитель',
  manager: 'Менеджер',
  employee: 'Сотрудник'
};

export async function renderEmployees(container, ctx) {
  const { employees } = await api('/api/employees');
  const isAdmin = ctx.user.role === 'admin';
  const heads = employees.filter((e) => e.role === 'admin' || e.role === 'head');

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">Ролевая модель доступа, отделы и команда</div>
        <h1 class="page-title">Сотрудники</h1>
      </div>
      ${isAdmin ? `<button class="btn btn-primary" id="btn-add-emp">${icon('plus', 15)} Добавить сотрудника</button>` : ''}
    </div>

    <div class="grid-3" style="margin-bottom: 20px;">
      <div class="card">
        <div class="eyebrow">Администратор</div>
        <div style="font-size: 13px; color: var(--text-secondary); margin-top: 6px;">Полный доступ ко всей CRM, сотрудникам, настройкам API-интеграций и статистике.</div>
      </div>
      <div class="card">
        <div class="eyebrow">Руководитель</div>
        <div style="font-size: 13px; color: var(--text-secondary); margin-top: 6px;">Просмотр своей команды, их клиентов, сделок, задач и показателей эффективности.</div>
      </div>
      <div class="card">
        <div class="eyebrow">Менеджер / Сотрудник</div>
        <div style="font-size: 13px; color: var(--text-secondary); margin-top: 6px;">Работа только с закреплёнными заявками, клиентами и задачами по выданным правам.</div>
      </div>
    </div>

    <div class="table-wrap">
      <table class="crm-table">
        <thead>
          <tr>
            <th>ФИО / Должность</th>
            <th>Email / Телефон</th>
            <th>Роль / Отдел</th>
            <th>Руководитель</th>
            <th>Показатели</th>
            <th>Статус</th>
            ${isAdmin ? '<th>Управление</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${employees.length === 0 ? `
            <tr><td colspan="${isAdmin ? 7 : 6}" style="text-align: center; padding: 32px; color: var(--text-muted);">Сотрудники пока не добавлены. Нажмите «Добавить сотрудника».</td></tr>
          ` : employees.map((e) => `
            <tr>
              <td>
                <strong>${escapeHtml(e.name)}</strong>
                <div style="font-size: 12px; color: var(--text-secondary);">${escapeHtml(e.position || '—')}</div>
                <div style="font-size: 11px; color: var(--text-muted);">С ${e.created_at ? formatDateTime(e.created_at) : '—'}</div>
              </td>
              <td>
                <div>${escapeHtml(e.email)}</div>
                <div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(e.phone || '—')}</div>
              </td>
              <td>
                <span class="pill ${e.role === 'admin' ? 'pill-solid' : ''}">${escapeHtml(ROLE_LABELS[e.role] || e.role)}</span>
                ${e.department ? `<div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">${escapeHtml(e.department)}</div>` : ''}
              </td>
              <td style="font-size: 13px; color: var(--text-secondary);">${escapeHtml(e.supervisor_name || '—')}</td>
              <td style="font-size: 12px; color: var(--text-secondary);">
                <div>Заявок: <strong>${e.leads_count || 0}</strong></div>
                <div>Успешных сделок: <strong>${e.won_deals_count || 0}</strong></div>
              </td>
              <td>
                <span class="pill ${e.is_active ? 'pill-dashed' : 'pill-muted'}">${e.is_active ? 'Активен' : 'Отключён'}</span>
              </td>
              ${isAdmin ? `
                <td>
                  <div style="display: flex; flex-direction: column; gap: 6px; align-items: flex-start;">
                    <button class="btn btn-secondary btn-sm" data-edit-emp="${e.id}">Настроить</button>
                    ${e.id !== ctx.user.id ? `<button class="btn btn-ghost btn-sm" style="color: #f87171;" data-delete-emp="${e.id}">Удалить</button>` : ''}
                  </div>
                </td>
              ` : ''}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  if (!isAdmin) return;

  container.querySelector('#btn-add-emp')?.addEventListener('click', () => openEmployeeModal(null, heads, ctx));
  container.querySelectorAll('[data-edit-emp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const emp = employees.find((x) => x.id === Number(btn.dataset.editEmp));
      if (emp) openEmployeeModal(emp, heads, ctx);
    });
  });
  container.querySelectorAll('[data-delete-emp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const emp = employees.find((x) => x.id === Number(btn.dataset.deleteEmp));
      if (emp) openDeleteEmployeeModal(emp, employees, ctx);
    });
  });
}

function openDeleteEmployeeModal(emp, employees, ctx) {
  const others = employees.filter((x) => x.id !== emp.id && x.is_active);
  ctx.openModal(`Удаление сотрудника: ${emp.name}`, `
    <form id="delete-emp-form">
      <p style="color: var(--text-secondary); margin-top: 0;">
        Подтвердите удаление учётной записи <strong>${escapeHtml(emp.name)}</strong> (${escapeHtml(emp.email)}).
        Чтобы не потерять активные заявки, клиентов и сделки, выберите нового ответственного сотрудника:
      </p>
      <div class="field">
        <label>Переназначить активные заявки и сделки</label>
        <select name="reassign_to_id" class="select">
          <option value="">Оставить без ответственного</option>
          ${others.map((o) => `<option value="${o.id}">${escapeHtml(o.name)} (${escapeHtml(ROLE_LABELS[o.role] || o.role)})</option>`).join('')}
        </select>
      </div>
      <div style="display: flex; justify-content: flex-end; gap: 10px;">
        <button type="button" class="btn btn-ghost" id="cancel-del-emp">Отмена</button>
        <button type="submit" class="btn btn-primary" style="background: #dc2626; border-color: #dc2626; color: #fff;">Удалить сотрудника</button>
      </div>
    </form>
  `, (modalEl) => {
    modalEl.querySelector('#cancel-del-emp').addEventListener('click', () => ctx.closeModal());
    modalEl.querySelector('#delete-emp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const reassignTo = new FormData(e.target).get('reassign_to_id');
      const qs = reassignTo ? `?reassign_to_id=${encodeURIComponent(reassignTo)}` : '';
      try {
        await api(`/api/employees/${emp.id}${qs}`, { method: 'DELETE' });
        ctx.closeModal();
        ctx.toast('Сотрудник удалён');
        ctx.refresh();
      } catch (err) {
        ctx.toast(err.message, true);
      }
    });
  });
}

function openEmployeeModal(emp, heads, ctx) {
  const isEdit = Boolean(emp);
  ctx.openModal(isEdit ? `Настройка сотрудника: ${emp.name}` : 'Новый сотрудник', `
    <form id="emp-form">
      <div class="grid-2">
        <div class="field">
          <label>ФИО</label>
          <input name="name" class="input" value="${escapeHtml(emp?.name || '')}" required>
        </div>
        <div class="field">
          <label>Телефон</label>
          <input name="phone" class="input" value="${escapeHtml(emp?.phone || '')}" placeholder="+7 776 ...">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label>Должность</label>
          <input name="position" class="input" value="${escapeHtml(emp?.position || '')}" placeholder="Например: Старший менеджер">
        </div>
        <div class="field">
          <label>Отдел</label>
          <input name="department" class="input" value="${escapeHtml(emp?.department || '')}" placeholder="Например: Отдел продаж">
        </div>
      </div>
      ${!isEdit ? `
        <div class="field">
          <label>Email (логин)</label>
          <input name="email" type="email" class="input" required placeholder="manager@dasavto.kz">
        </div>
      ` : ''}
      <div class="grid-2">
        <div class="field">
          <label>Роль в CRM</label>
          <select name="role" class="select">
            <option value="manager" ${emp?.role === 'manager' ? 'selected' : ''}>Менеджер</option>
            <option value="head" ${emp?.role === 'head' ? 'selected' : ''}>Руководитель</option>
            <option value="admin" ${emp?.role === 'admin' ? 'selected' : ''}>Администратор</option>
            <option value="employee" ${emp?.role === 'employee' ? 'selected' : ''}>Сотрудник</option>
          </select>
        </div>
        <div class="field">
          <label>Руководитель</label>
          <select name="supervisor_id" class="select">
            <option value="">Не назначен</option>
            ${heads.filter((h) => !emp || h.id !== emp.id).map((h) =>
              `<option value="${h.id}" ${emp?.supervisor_id === h.id ? 'selected' : ''}>${escapeHtml(h.name)}</option>`
            ).join('')}
          </select>
        </div>
      </div>
      <div class="field">
        <label>${isEdit ? 'Новый пароль (необязательно)' : 'Пароль'}</label>
        <input name="password" type="password" class="input" ${isEdit ? '' : 'required'} placeholder="Минимум 6 символов">
      </div>
      <div class="card" style="margin-bottom: 16px; padding: 12px;">
        <div class="eyebrow" style="margin-bottom: 8px;">Гранулярные права</div>
        <label style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px; cursor: pointer;">
          <input type="checkbox" name="can_view_unassigned" ${emp ? (emp.can_view_unassigned ? 'checked' : '') : 'checked'}>
          <span>Видеть и брать нераспределённые входящие заявки</span>
        </label>
        <label style="display: flex; align-items: center; gap: 8px; margin-bottom: 6px; cursor: pointer;">
          <input type="checkbox" name="can_merge_duplicates" ${emp ? (emp.can_merge_duplicates ? 'checked' : '') : 'checked'}>
          <span>Объединять дубликаты клиентов</span>
        </label>
        ${isEdit ? `
          <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
            <input type="checkbox" name="is_active" ${emp.is_active ? 'checked' : ''}>
            <span>Учётная запись активна</span>
          </label>
        ` : ''}
      </div>
      <div style="display: flex; justify-content: flex-end; gap: 10px;">
        <button type="button" class="btn btn-ghost" id="cancel-emp">Отмена</button>
        <button type="submit" class="btn btn-primary">${isEdit ? 'Сохранить' : 'Создать сотрудника'}</button>
      </div>
    </form>
  `, (modalEl) => {
    modalEl.querySelector('#cancel-emp').addEventListener('click', () => ctx.closeModal());
    modalEl.querySelector('#emp-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const submitBtn = e.target.querySelector('button[type="submit"]');
      if (submitBtn) submitBtn.disabled = true;
      const fd = new FormData(e.target);
      const body = {
        name: fd.get('name'),
        phone: fd.get('phone'),
        position: fd.get('position'),
        department: fd.get('department'),
        supervisor_id: fd.get('supervisor_id') ? Number(fd.get('supervisor_id')) : null,
        role: fd.get('role'),
        can_view_unassigned: fd.get('can_view_unassigned') === 'on',
        can_merge_duplicates: fd.get('can_merge_duplicates') === 'on'
      };
      if (fd.get('password')) body.password = fd.get('password');
      try {
        if (isEdit) {
          body.is_active = fd.get('is_active') === 'on';
          await api(`/api/employees/${emp.id}`, { method: 'PATCH', body });
          ctx.toast('Данные сотрудника обновлены');
        } else {
          body.email = fd.get('email');
          await api('/api/employees', { method: 'POST', body });
          ctx.toast('Сотрудник добавлен');
        }
        ctx.closeModal();
        ctx.refresh();
      } catch (err) {
        ctx.toast(err.message, true);
        if (submitBtn) submitBtn.disabled = false;
      }
    });
  });
}

export async function renderTrash(container, ctx) {
  if (ctx.user.role !== 'admin') {
    container.innerHTML = `<div class="card"><strong>Доступ ограничен:</strong> раздел «Корзина» доступен только Администратору.</div>`;
    return;
  }
  const { leads, clients } = await api('/api/trash');

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">Мягкое удаление и восстановление данных</div>
        <h1 class="page-title">Корзина</h1>
      </div>
    </div>

    <div class="card" style="margin-bottom: 18px;">
      <h2 style="font-size: 16px; margin: 0 0 12px 0;">Удалённые заявки (${leads.length})</h2>
      ${leads.length === 0 ? `<div style="color: var(--text-muted); font-size: 13px;">Корзина заявок пуста.</div>` : `
        <div class="table-wrap">
          <table class="crm-table">
            <thead>
              <tr><th>Заявка</th><th>Контакт</th><th>Удалена</th><th>Действие</th></tr>
            </thead>
            <tbody>
              ${leads.map((l) => `
                <tr>
                  <td><strong>#${l.id} ${escapeHtml(l.contact_name)}</strong><div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(l.channel)} • ${escapeHtml(l.car_interest || '—')}</div></td>
                  <td>${escapeHtml(l.phone || '—')}</td>
                  <td style="font-size: 12px; color: var(--text-secondary);">${l.deleted_at ? formatDateTime(l.deleted_at) : '—'}<div style="color: var(--text-muted);">${escapeHtml(l.deleted_by_name || '—')}</div></td>
                  <td><button class="btn btn-secondary btn-sm" data-restore-lead="${l.id}">Восстановить</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>

    <div class="card">
      <h2 style="font-size: 16px; margin: 0 0 12px 0;">Удалённые клиенты (${clients.length})</h2>
      ${clients.length === 0 ? `<div style="color: var(--text-muted); font-size: 13px;">Корзина клиентов пуста.</div>` : `
        <div class="table-wrap">
          <table class="crm-table">
            <thead>
              <tr><th>Клиент</th><th>Связи</th><th>Удалён</th><th>Действие</th></tr>
            </thead>
            <tbody>
              ${clients.map((c) => `
                <tr>
                  <td><strong>${escapeHtml(c.full_name)}</strong><div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(c.phone || '—')}</div></td>
                  <td style="font-size: 12px; color: var(--text-secondary);">Сделок: ${c.deals_count} • Задач: ${c.tasks_count} • Сообщений: ${c.comms_count}</td>
                  <td style="font-size: 12px; color: var(--text-secondary);">${c.deleted_at ? formatDateTime(c.deleted_at) : '—'}<div style="color: var(--text-muted);">${escapeHtml(c.deleted_by_name || '—')}</div></td>
                  <td><button class="btn btn-secondary btn-sm" data-restore-client="${c.id}">Восстановить</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </div>
  `;

  container.querySelectorAll('[data-restore-lead]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/leads/${btn.dataset.restoreLead}/restore`, { method: 'POST', body: {} });
        ctx.toast('Заявка восстановлена');
        ctx.refresh();
      } catch (err) {
        ctx.toast(err.message, true);
      }
    });
  });

  container.querySelectorAll('[data-restore-client]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await api(`/api/clients/${btn.dataset.restoreClient}/restore`, { method: 'POST', body: {} });
        ctx.toast('Клиент восстановлен');
        ctx.refresh();
      } catch (err) {
        ctx.toast(err.message, true);
      }
    });
  });
}

export async function renderSettings(container, ctx) {
  if (ctx.user.role === 'manager') {
    container.innerHTML = `
      <div class="card">
        <div class="eyebrow">Ограничение доступа</div>
        <h2 style="margin: 4px 0 8px 0;">Настройки и интеграции</h2>
        <p style="color: var(--text-secondary);">Раздел управления API-ключами WhatsApp, Instagram, Telegram и формой сайта доступен только Администратору и Руководителю.</p>
      </div>
    `;
    return;
  }

  const { integrations } = await api('/api/integrations');
  const isAdmin = ctx.user.role === 'admin';
  const origin = window.location.origin;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">API-ключи, токены (AES-256-GCM) и Webhook-подключения</div>
        <h1 class="page-title">Настройки и интеграции</h1>
      </div>
      <a class="btn btn-primary" href="/apply" target="_blank">${icon('external', 15)} Открыть форму заявок сайта</a>
    </div>

    <div class="grid-2">
      ${integrations.map((item) => renderIntegrationCard(item, origin, isAdmin)).join('')}
    </div>
  `;

  if (!isAdmin) return;

  container.querySelectorAll('[data-int-form]').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const provider = form.dataset.intForm;
      const fd = new FormData(form);
      const isEnabled = fd.get('is_enabled') === 'on';
      const config = {};
      for (const [k, v] of fd.entries()) {
        if (k === 'is_enabled') continue;
        config[k] = v;
      }
      if (provider === 'website') {
        config.auto_assign_round_robin = fd.get('auto_assign_round_robin') === 'on';
        config.allow_public_form = true;
      }
      await api(`/api/integrations/${provider}`, {
        method: 'PUT',
        body: { is_enabled: isEnabled, config }
      });
      ctx.toast(`Настройки ${provider} сохранены (токены зашифрованы)`);
      ctx.refresh();
    });
  });

  container.querySelectorAll('[data-test-int]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const provider = btn.dataset.testInt;
      const res = await api(`/api/integrations/${provider}/test`, { method: 'POST', body: {} });
      ctx.toast(`Тестовая заявка #${res.result.lead.id} принята (${res.result.lead.channel})`);
      ctx.refresh();
    });
  });
}

function renderIntegrationCard(item, origin, isAdmin) {
  const cfg = item.config || {};
  const disabledAttr = isAdmin ? '' : 'disabled';
  let fieldsHtml = '';

  if (item.provider === 'whatsapp') {
    fieldsHtml = `
      <div class="grid-2">
        <div class="field"><label>Phone Number ID</label><input name="phone_number_id" class="input" value="${escapeHtml(cfg.phone_number_id || '')}" ${disabledAttr}></div>
        <div class="field"><label>Business Account ID</label><input name="business_account_id" class="input" value="${escapeHtml(cfg.business_account_id || '')}" ${disabledAttr}></div>
      </div>
      <div class="field"><label>Permanent Access Token</label><input name="access_token" class="input" value="${escapeHtml(cfg.access_token || '')}" placeholder="EAAG..." ${disabledAttr}></div>
      <div class="grid-2">
        <div class="field"><label>Verify Token</label><input name="verify_token" class="input" value="${escapeHtml(cfg.verify_token || '')}" ${disabledAttr}></div>
        <div class="field"><label>App Secret (HMAC)</label><input name="app_secret" class="input" value="${escapeHtml(cfg.app_secret || '')}" placeholder="Необязательно в тесте" ${disabledAttr}></div>
      </div>
    `;
  } else if (item.provider === 'instagram') {
    fieldsHtml = `
      <div class="grid-2">
        <div class="field"><label>Instagram Account</label><input name="instagram_account_id" class="input" value="${escapeHtml(cfg.instagram_account_id || '')}" ${disabledAttr}></div>
        <div class="field"><label>Meta Page ID</label><input name="page_id" class="input" value="${escapeHtml(cfg.page_id || '')}" ${disabledAttr}></div>
      </div>
      <div class="field"><label>Instagram Messaging Token</label><input name="access_token" class="input" value="${escapeHtml(cfg.access_token || '')}" ${disabledAttr}></div>
      <div class="field"><label>Verify Token</label><input name="verify_token" class="input" value="${escapeHtml(cfg.verify_token || '')}" ${disabledAttr}></div>
    `;
  } else if (item.provider === 'telegram') {
    fieldsHtml = `
      <div class="grid-2">
        <div class="field"><label>Bot Username</label><input name="bot_username" class="input" value="${escapeHtml(cfg.bot_username || '')}" ${disabledAttr}></div>
        <div class="field"><label>Webhook Secret Token</label><input name="secret_token" class="input" value="${escapeHtml(cfg.secret_token || '')}" ${disabledAttr}></div>
      </div>
      <div class="field"><label>Bot API Token</label><input name="bot_token" class="input" value="${escapeHtml(cfg.bot_token || '')}" ${disabledAttr}></div>
    `;
  } else {
    fieldsHtml = `
      <div class="field"><label>Публичный API-ключ виджета</label><input name="api_key" class="input" value="${escapeHtml(cfg.api_key || '')}" ${disabledAttr}></div>
      <label style="display: flex; align-items: center; gap: 8px; margin-bottom: 12px; cursor: pointer;">
        <input type="checkbox" name="auto_assign_round_robin" ${cfg.auto_assign_round_robin ? 'checked' : ''} ${disabledAttr}>
        <span>Автоматически распределять заявки с сайта между активными менеджерами</span>
      </label>
    `;
  }

  return `
    <div class="card">
      <form data-int-form="${item.provider}">
        <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 14px;">
          <div>
            <div class="eyebrow">${escapeHtml(item.provider)}</div>
            <h2 style="margin: 2px 0 0 0; font-size: 17px;">${escapeHtml(item.name)}</h2>
          </div>
          <label style="display: inline-flex; align-items: center; gap: 6px; cursor: pointer;">
            <input type="checkbox" name="is_enabled" ${item.is_enabled ? 'checked' : ''} ${disabledAttr}>
            <span class="pill ${item.is_enabled ? 'pill-solid' : 'pill-muted'}">${item.is_enabled ? 'Включена' : 'Отключена'}</span>
          </label>
        </div>

        <div style="font-size: 12px; padding: 8px 10px; background: var(--bg-root); border: 1px solid var(--border-subtle); border-radius: 6px; margin-bottom: 14px;">
          <div style="color: var(--text-muted);">Webhook / Endpoint URL:</div>
          <code style="word-break: break-all;">${escapeHtml(origin + item.webhook_path)}</code>
          <div style="color: var(--text-muted); margin-top: 4px;">Последнее событие: ${item.last_event_at ? formatDateTime(item.last_event_at) : 'нет данных'}</div>
        </div>

        ${fieldsHtml}

        ${isAdmin ? `
          <div style="display: flex; justify-content: space-between; gap: 8px; margin-top: 10px; flex-wrap: wrap;">
            <button type="button" class="btn btn-secondary btn-sm" data-test-int="${item.provider}">Тест входящего обращения</button>
            <button type="submit" class="btn btn-primary btn-sm">Сохранить настройки</button>
          </div>
        ` : ''}
      </form>
    </div>
  `;
}
