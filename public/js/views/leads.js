import { api, escapeHtml, formatDateTime } from '../api.js';
import { icon } from '../icons.js';

const STATUS_LABELS = {
  new: 'Новая',
  in_progress: 'В работе',
  qualified: 'В сделке',
  duplicate_pending: 'Дубль (требует слияния)',
  merged: 'Объединена',
  closed: 'Закрыта'
};

export async function renderLeads(container, ctx) {
  const filters = ctx.state.leadFilters || { channel: 'all', status: 'all', q: '' };
  const qs = new URLSearchParams(filters).toString();
  const [{ leads }, { employees }] = await Promise.all([
    api(`/api/leads?${qs}`),
    api('/api/employees')
  ]);

  const dupCount = leads.filter((l) => l.status === 'duplicate_pending').length;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">Все входящие каналы • Instagram, TikTok, WhatsApp, Telegram, Сайт</div>
        <h1 class="page-title">Заявки</h1>
      </div>
      <div style="display: flex; gap: 8px;">
        <button class="btn btn-primary" id="btn-add-lead">${icon('plus', 15)} Добавить заявку</button>
      </div>
    </div>

    ${dupCount > 0 ? `
      <div class="card card-hero" style="margin-bottom: 18px; display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap;">
        <div>
          <div class="eyebrow">Защита от дублирования</div>
          <div style="font-weight: 700; font-size: 16px; margin-top: 2px;">Обнаружено повторных обращений: ${dupCount}</div>
          <div style="color: var(--text-secondary); font-size: 13px;">Объедините обращения в существующую карточку клиента с сохранением всей истории переписки.</div>
        </div>
        <button class="btn btn-primary btn-sm" id="filter-dups-btn">Показать только дубликаты</button>
      </div>
    ` : ''}

    <div class="toolbar">
      <input id="lead-search" class="input" placeholder="Поиск по имени, телефону, авто..." value="${escapeHtml(filters.q)}">
      <select id="lead-channel" class="select">
        <option value="all" ${filters.channel === 'all' ? 'selected' : ''}>Все каналы</option>
        ${['Instagram', 'TikTok', 'WhatsApp', 'Telegram', 'Сайт', 'Телефон'].map((ch) =>
          `<option value="${ch}" ${filters.channel === ch ? 'selected' : ''}>${ch}</option>`
        ).join('')}
      </select>
      <select id="lead-status" class="select">
        <option value="all" ${filters.status === 'all' ? 'selected' : ''}>Все статусы</option>
        ${Object.entries(STATUS_LABELS).map(([k, v]) =>
          `<option value="${k}" ${filters.status === k ? 'selected' : ''}>${v}</option>`
        ).join('')}
      </select>
    </div>

    <div class="table-wrap">
      <table class="crm-table">
        <thead>
          <tr>
            <th>Дата / Канал</th>
            <th>Контакт</th>
            <th>Интерес и кредит</th>
            <th>Обращение</th>
            <th>Статус / Ответственный</th>
            <th>Действия</th>
          </tr>
        </thead>
        <tbody>
          ${leads.length === 0 ? '<tr><td colspan="6" style="color: var(--text-muted);">По выбранным фильтрам заявок нет</td></tr>' : leads.map((l) => `
            <tr>
              <td>
                <span class="pill">${escapeHtml(l.channel)}</span>
                <div style="font-size: 12px; color: var(--text-muted); margin-top: 6px;">${formatDateTime(l.created_at)}</div>
              </td>
              <td>
                <div style="font-weight: 700;">${escapeHtml(l.contact_name)}</div>
                <div style="font-size: 12px; color: var(--text-secondary);">${escapeHtml(l.phone || 'Телефон не указан')}</div>
                ${l.instagram_handle ? `<div style="font-size: 12px; color: var(--text-muted);">IG: @${escapeHtml(l.instagram_handle)}</div>` : ''}
                ${l.telegram_username ? `<div style="font-size: 12px; color: var(--text-muted);">TG: @${escapeHtml(l.telegram_username)}</div>` : ''}
              </td>
              <td>
                <div style="font-weight: 600;">${escapeHtml(l.car_interest || 'Авто уточняется')}</div>
                <div style="font-size: 12px; color: var(--text-secondary);">${escapeHtml(l.body_type)} • ${escapeHtml(l.down_payment_type)}</div>
                ${l.credit_history_note ? `<div style="font-size: 12px; color: var(--text-muted);">КИ: ${escapeHtml(l.credit_history_note)}</div>` : ''}
              </td>
              <td style="max-width: 280px;">
                <div style="font-size: 13px; color: var(--text-secondary);">${escapeHtml(l.message || '—')}</div>
                ${l.status === 'duplicate_pending' && l.duplicate_client_name ? `
                  <div style="margin-top: 8px; padding: 8px; border: 1px dashed var(--border-strong); border-radius: 6px; font-size: 12px;">
                    Совпадение с карточкой: <button class="link-btn" data-open-client="${l.duplicate_of_client_id}">${escapeHtml(l.duplicate_client_name)}</button>
                  </div>
                ` : ''}
              </td>
              <td>
                <div style="margin-bottom: 6px;">
                  <span class="pill ${l.status === 'duplicate_pending' ? 'pill-solid' : (l.status === 'new' ? 'pill-dashed' : '')}">
                    ${escapeHtml(STATUS_LABELS[l.status] || l.status)}
                  </span>
                </div>
                ${ctx.user.role !== 'manager' ? `
                  <select class="select" style="padding: 4px 8px; font-size: 12px;" data-assign-lead="${l.id}">
                    <option value="">Не назначен</option>
                    ${employees.filter((e) => e.is_active).map((e) =>
                      `<option value="${e.id}" ${l.assigned_manager_id === e.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`
                    ).join('')}
                  </select>
                ` : `<div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(l.manager_name || 'Свободная')}</div>`}
              </td>
              <td>
                <div style="display: flex; flex-direction: column; gap: 6px; align-items: flex-start;">
                  ${l.status === 'duplicate_pending' ? `
                    <button class="btn btn-primary btn-sm" data-merge-lead="${l.id}">${icon('merge', 13)} Объединить</button>
                  ` : ''}
                  ${!l.deal_id && l.status !== 'merged' && l.status !== 'closed' ? `
                    <button class="btn btn-secondary btn-sm" data-convert-lead="${l.id}">В сделку</button>
                  ` : ''}
                  ${l.client_id ? `
                    <button class="btn btn-ghost btn-sm" data-open-client="${l.client_id}">Карточка клиента</button>
                  ` : ''}
                  ${l.status === 'new' ? `
                    <button class="btn btn-ghost btn-sm" data-take-lead="${l.id}">Взять в работу</button>
                  ` : ''}
                </div>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  const applyFilter = () => {
    ctx.state.leadFilters = {
      q: container.querySelector('#lead-search').value,
      channel: container.querySelector('#lead-channel').value,
      status: container.querySelector('#lead-status').value
    };
    ctx.refresh();
  };

  let timer;
  container.querySelector('#lead-search').addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(applyFilter, 260);
  });
  container.querySelector('#lead-channel').addEventListener('change', applyFilter);
  container.querySelector('#lead-status').addEventListener('change', applyFilter);
  container.querySelector('#btn-add-lead').addEventListener('click', () => ctx.openNewLeadModal());

  container.querySelector('#filter-dups-btn')?.addEventListener('click', () => {
    ctx.state.leadFilters = { ...filters, status: 'duplicate_pending' };
    ctx.refresh();
  });

  container.querySelectorAll('[data-open-client]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.openClientDrawer(Number(btn.dataset.openClient)));
  });

  container.querySelectorAll('[data-assign-lead]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      await api(`/api/leads/${sel.dataset.assignLead}`, {
        method: 'PATCH',
        body: { assigned_manager_id: sel.value ? Number(sel.value) : null }
      });
      ctx.toast('Ответственный назначен');
      ctx.refresh();
    });
  });

  container.querySelectorAll('[data-take-lead]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/leads/${btn.dataset.takeLead}`, {
        method: 'PATCH',
        body: { status: 'in_progress' }
      });
      ctx.toast('Заявка взята в работу');
      ctx.refresh();
    });
  });

  container.querySelectorAll('[data-merge-lead]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lead = leads.find((x) => x.id === Number(btn.dataset.mergeLead));
      if (lead) openMergeModal(lead, ctx);
    });
  });

  container.querySelectorAll('[data-convert-lead]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lead = leads.find((x) => x.id === Number(btn.dataset.convertLead));
      if (lead) openConvertLeadModal(lead, employees, ctx);
    });
  });
}

function openMergeModal(lead, ctx) {
  ctx.openModal('Объединение дублирующегося обращения', `
    <p style="color: var(--text-secondary); margin-top: 0;">
      Система обнаружила совпадение по контактам. Объединение добавит новое обращение в историю существующей карточки клиента без потери переписки.
    </p>
    <div class="grid-2" style="margin-bottom: 18px;">
      <div class="card">
        <div class="eyebrow">Существующий клиент #${lead.duplicate_of_client_id}</div>
        <div style="font-weight: 700; font-size: 16px; margin-top: 6px;">${escapeHtml(lead.duplicate_client_name || 'Клиент')}</div>
        <div style="font-size: 13px; color: var(--text-secondary); margin-top: 4px;">Тел: ${escapeHtml(lead.duplicate_client_phone || '—')}</div>
        <div style="font-size: 13px; color: var(--text-secondary);">Авто: ${escapeHtml(lead.duplicate_client_car || '—')}</div>
        <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">Первый канал: ${escapeHtml(lead.duplicate_client_source || '—')}</div>
      </div>
      <div class="card" style="border-style: dashed;">
        <div class="eyebrow">Новое обращение #${lead.id} (${escapeHtml(lead.channel)})</div>
        <div style="font-weight: 700; font-size: 16px; margin-top: 6px;">${escapeHtml(lead.contact_name)}</div>
        <div style="font-size: 13px; color: var(--text-secondary); margin-top: 4px;">Тел: ${escapeHtml(lead.phone || '—')}</div>
        <div style="font-size: 13px; color: var(--text-secondary);">Авто: ${escapeHtml(lead.car_interest || '—')}</div>
        <div style="font-size: 12px; color: var(--text-muted); margin-top: 6px;">«${escapeHtml(lead.message || 'Без текста')}»</div>
      </div>
    </div>
    <div style="display: flex; justify-content: flex-end; gap: 10px;">
      <button class="btn btn-ghost" id="cancel-merge">Отмена</button>
      <button class="btn btn-primary" id="confirm-merge">${icon('merge', 15)} Объединить в одну карточку</button>
    </div>
  `, (modalEl) => {
    modalEl.querySelector('#cancel-merge').addEventListener('click', () => ctx.closeModal());
    modalEl.querySelector('#confirm-merge').addEventListener('click', async () => {
      await api(`/api/leads/${lead.id}/merge`, {
        method: 'POST',
        body: { target_client_id: lead.duplicate_of_client_id }
      });
      ctx.closeModal();
      ctx.toast('Обращения объединены, история общения сохранена');
      ctx.refresh();
      ctx.openClientDrawer(lead.duplicate_of_client_id);
    });
  });
}

function openConvertLeadModal(lead, employees, ctx) {
  const parts = (lead.car_interest || '').trim().split(/\s+/);
  const guessBrand = parts[0] || '';
  const guessModel = parts.slice(1).join(' ');

  ctx.openModal('Перевести заявку в сделку', `
    <form id="convert-lead-form">
      <div class="grid-2">
        <div class="field">
          <label>Марка автомобиля</label>
          <input name="car_brand" class="input" value="${escapeHtml(guessBrand)}" placeholder="Например: Hyundai" required>
        </div>
        <div class="field">
          <label>Модель</label>
          <input name="car_model" class="input" value="${escapeHtml(guessModel)}" placeholder="Например: Elantra">
        </div>
      </div>
      <div class="grid-3">
        <div class="field">
          <label>Тип кузова</label>
          <select name="body_type" class="select">
            ${['Седан', 'Минивэн', 'Кроссовер', 'Другое'].map((b) => `<option value="${b}" ${lead.body_type === b ? 'selected' : ''}>${b}</option>`).join('')}
          </select>
        </div>
        <div class="field">
          <label>Состояние</label>
          <select name="car_condition" class="select">
            <option value="С пробегом" ${lead.car_condition === 'С пробегом' ? 'selected' : ''}>С пробегом</option>
            <option value="Новый" ${lead.car_condition === 'Новый' ? 'selected' : ''}>Новый</option>
          </select>
        </div>
        <div class="field">
          <label>Год выпуска</label>
          <input name="car_year" type="number" class="input" value="2022">
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label>Стоимость авто (₸)</label>
          <input name="price_kzt" type="number" class="input" value="11500000" required>
        </div>
        <div class="field">
          <label>Кредитная история</label>
          <select name="credit_history_type" class="select">
            <option value="Любая КИ">Любая КИ</option>
            <option value="Хорошая КИ">Хорошая КИ</option>
            <option value="Сложная КИ">Сложная КИ</option>
          </select>
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label>Условия ПВ</label>
          <select name="no_down_payment" class="select">
            <option value="1" ${lead.down_payment_type === 'Без ПВ' ? 'selected' : ''}>Без первоначального взноса (0 ₸)</option>
            <option value="0" ${lead.down_payment_type !== 'Без ПВ' ? 'selected' : ''}>С первоначальным взносом</option>
          </select>
        </div>
        <div class="field">
          <label>Ответственный менеджер</label>
          <select name="assigned_manager_id" class="select" ${ctx.user.role === 'manager' ? 'disabled' : ''}>
            ${employees.filter((e) => e.is_active).map((e) =>
              `<option value="${e.id}" ${(lead.assigned_manager_id || ctx.user.id) === e.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`
            ).join('')}
          </select>
        </div>
      </div>
      <div style="display: flex; justify-content: flex-end; gap: 10px; margin-top: 12px;">
        <button type="button" class="btn btn-ghost" id="cancel-conv">Отмена</button>
        <button type="submit" class="btn btn-primary">Создать сделку</button>
      </div>
    </form>
  `, (modalEl) => {
    modalEl.querySelector('#cancel-conv').addEventListener('click', () => ctx.closeModal());
    modalEl.querySelector('#convert-lead-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = Object.fromEntries(fd.entries());
      body.no_down_payment = body.no_down_payment === '1';
      await api(`/api/leads/${lead.id}/convert`, { method: 'POST', body });
      ctx.closeModal();
      ctx.toast('Сделка создана и добавлена в воронку');
      ctx.navigate('funnel');
    });
  });
}
