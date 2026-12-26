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
  const filters = ctx.state.leadFilters || { channel: 'all', status: 'all', q: '', assigned_manager_id: 'all' };
  const qs = new URLSearchParams(filters).toString();
  const [{ leads }, { employees }] = await Promise.all([
    api(`/api/leads?${qs}`),
    api('/api/employees')
  ]);

  const canAssign = ctx.user.role === 'admin' || ctx.user.role === 'head';
  const filteredLeads = filters.assigned_manager_id && filters.assigned_manager_id !== 'all'
    ? leads.filter((l) => filters.assigned_manager_id === 'unassigned' ? !l.assigned_manager_id : String(l.assigned_manager_id) === String(filters.assigned_manager_id))
    : leads;
  const dupCount = filteredLeads.filter((l) => l.status === 'duplicate_pending').length;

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
      <input id="lead-search" class="input" placeholder="Поиск по имени, телефону, авто..." value="${escapeHtml(filters.q || '')}">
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
      ${canAssign ? `
        <select id="lead-manager" class="select">
          <option value="all" ${!filters.assigned_manager_id || filters.assigned_manager_id === 'all' ? 'selected' : ''}>Все сотрудники</option>
          <option value="unassigned" ${filters.assigned_manager_id === 'unassigned' ? 'selected' : ''}>Не назначены</option>
          ${employees.filter((e) => e.is_active).map((e) =>
            `<option value="${e.id}" ${String(filters.assigned_manager_id) === String(e.id) ? 'selected' : ''}>${escapeHtml(e.name)}</option>`
          ).join('')}
        </select>
      ` : ''}
    </div>

    ${canAssign ? `
      <div id="bulk-assign-bar" class="card" style="display: none; margin-bottom: 12px; padding: 10px 14px; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
        <div style="font-size: 13px;">Выбрано заявок: <strong id="bulk-selected-count">0</strong></div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap; align-items: center;">
          <select id="bulk-manager-select" class="select" style="min-height: 36px; padding: 4px 10px;">
            <option value="">Выберите сотрудника...</option>
            ${employees.filter((e) => e.is_active).map((e) => `<option value="${e.id}">${escapeHtml(e.name)}</option>`).join('')}
          </select>
          <button class="btn btn-primary btn-sm" id="bulk-assign-btn">Назначить</button>
          ${ctx.user.role === 'admin' ? '<button class="btn btn-ghost btn-sm" style="color: #f87171; border: 1px solid rgba(248,113,113,0.4);" id="bulk-delete-btn">Удалить выбранные</button>' : ''}
        </div>
      </div>
    ` : ''}

    <div class="table-wrap">
      <table class="crm-table">
        <thead>
          <tr>
            ${canAssign ? '<th style="width: 34px;"><input type="checkbox" id="leads-select-all"></th>' : ''}
            <th>Дата / Канал</th>
            <th>Контакт</th>
            <th>Интерес и кредит</th>
            <th>Обращение</th>
            <th>Статус / Ответственный</th>
            <th>Действия</th>
          </tr>
        </thead>
        <tbody>
          ${filteredLeads.length === 0 ? `
            <tr>
              <td colspan="${canAssign ? 7 : 6}" style="text-align: center; padding: 36px 16px; color: var(--text-muted);">
                <div style="margin-bottom: 10px;">Заявок пока нет.</div>
                <button class="btn btn-secondary btn-sm" id="empty-add-lead">${icon('plus', 14)} Добавить первую заявку</button>
              </td>
            </tr>
          ` : filteredLeads.map((l) => `
            <tr>
              ${canAssign ? `<td><input type="checkbox" class="lead-row-check" value="${l.id}"></td>` : ''}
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
                ${canAssign ? `
                  <select class="select" style="padding: 4px 8px; font-size: 12px;" data-assign-lead="${l.id}">
                    <option value="">Не назначен</option>
                    ${employees.filter((e) => e.is_active).map((e) =>
                      `<option value="${e.id}" ${l.assigned_manager_id === e.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`
                    ).join('')}
                  </select>
                ` : `<div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(l.manager_name || 'Свободная')}</div>`}
                ${l.assigned_at ? `<div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">Назначена: ${formatDateTime(l.assigned_at)}</div>` : ''}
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
                  <button class="btn btn-ghost btn-sm" data-lead-history="${l.id}">История назначений</button>
                  ${ctx.user.role === 'admin' ? `<button class="btn btn-ghost btn-sm" style="color: #f87171;" data-delete-lead="${l.id}">Удалить</button>` : ''}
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
      status: container.querySelector('#lead-status').value,
      assigned_manager_id: container.querySelector('#lead-manager')?.value || 'all'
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
  container.querySelector('#lead-manager')?.addEventListener('change', applyFilter);
  container.querySelector('#btn-add-lead').addEventListener('click', () => ctx.openNewLeadModal());
  container.querySelector('#empty-add-lead')?.addEventListener('click', () => ctx.openNewLeadModal());

  container.querySelector('#filter-dups-btn')?.addEventListener('click', () => {
    ctx.state.leadFilters = { ...filters, status: 'duplicate_pending' };
    ctx.refresh();
  });

  if (canAssign) {
    const bulkBar = container.querySelector('#bulk-assign-bar');
    const countEl = container.querySelector('#bulk-selected-count');
    const selectAll = container.querySelector('#leads-select-all');
    const rowChecks = Array.from(container.querySelectorAll('.lead-row-check'));
    const syncBulk = () => {
      const selected = rowChecks.filter((c) => c.checked).map((c) => Number(c.value));
      countEl.textContent = String(selected.length);
      bulkBar.style.display = selected.length > 0 ? 'flex' : 'none';
    };
    selectAll?.addEventListener('change', () => {
      rowChecks.forEach((c) => { c.checked = selectAll.checked; });
      syncBulk();
    });
    rowChecks.forEach((c) => c.addEventListener('change', syncBulk));
    container.querySelector('#bulk-assign-btn')?.addEventListener('click', async () => {
      const selected = rowChecks.filter((c) => c.checked).map((c) => Number(c.value));
      const mgrId = container.querySelector('#bulk-manager-select').value;
      if (!mgrId) return ctx.toast('Выберите сотрудника для назначения', true);
      try {
        await api('/api/leads/bulk-assign', {
          method: 'POST',
          body: { lead_ids: selected, assigned_manager_id: Number(mgrId) }
        });
        ctx.toast(`Назначено заявок: ${selected.length}`);
        ctx.refresh();
      } catch (err) {
        ctx.toast(err.message, true);
      }
    });
    container.querySelector('#bulk-delete-btn')?.addEventListener('click', () => {
      const selected = rowChecks.filter((c) => c.checked).map((c) => Number(c.value));
      if (selected.length === 0) return;
      ctx.openModal(`Массовое удаление заявок (${selected.length})`, `
        <p style="color: var(--text-secondary); margin-top: 0;">
          Вы действительно хотите удалить выбранные заявки (${selected.length} шт.)?
        </p>
        <p style="font-size: 12px; color: var(--text-muted);">
          Заявки будут перемещены в «Корзина» и удалены из синхронизации Supabase.
        </p>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button class="btn btn-ghost" id="cancel-bulk-del">Отмена</button>
          <button class="btn btn-primary" style="background: #dc2626; border-color: #dc2626; color: #fff;" id="confirm-bulk-del">Удалить все выбранные</button>
        </div>
      `, (modalEl) => {
        modalEl.querySelector('#cancel-bulk-del').addEventListener('click', () => ctx.closeModal());
        modalEl.querySelector('#confirm-bulk-del').addEventListener('click', async () => {
          try {
            const res = await api('/api/leads/bulk-delete', {
              method: 'POST',
              body: { lead_ids: selected }
            });
            ctx.closeModal();
            ctx.toast(`Удалено заявок: ${res.count}`);
            ctx.refresh();
          } catch (err) {
            ctx.toast(err.message, true);
          }
        });
      });
    });
  }

  container.querySelectorAll('[data-lead-history]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const leadId = Number(btn.dataset.leadHistory);
      try {
        const { history } = await api(`/api/leads/${leadId}/history`);
        ctx.openModal(`История назначений заявки #${leadId}`, history.length === 0
          ? `<div style="color: var(--text-muted); padding: 12px 0;">История переназначений пока пуста.</div>`
          : `<div style="display: flex; flex-direction: column; gap: 10px;">
              ${history.map((h) => `
                <div class="card" style="padding: 10px 12px;">
                  <div style="font-size: 13px;">
                    <strong>${escapeHtml(h.from_manager_name || 'Не назначен')}</strong> → <strong>${escapeHtml(h.to_manager_name || 'Не назначен')}</strong>
                  </div>
                  <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">
                    Кто назначил: ${escapeHtml(h.assigned_by_name || 'Система')} • ${formatDateTime(h.created_at)}
                  </div>
                  ${h.note ? `<div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">${escapeHtml(h.note)}</div>` : ''}
                </div>
              `).join('')}
            </div>`
        );
      } catch (err) {
        ctx.toast(err.message, true);
      }
    });
  });

  container.querySelectorAll('[data-delete-lead]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lead = filteredLeads.find((x) => x.id === Number(btn.dataset.deleteLead));
      if (!lead) return;
      ctx.openModal(`Удаление заявки #${lead.id}`, `
        <p style="color: var(--text-secondary); margin-top: 0;">
          Вы действительно хотите переместить в корзину заявку <strong>${escapeHtml(lead.contact_name)}</strong> (${escapeHtml(lead.phone || 'без телефона')})?
        </p>
        <p style="font-size: 12px; color: var(--text-muted);">
          Карточка исчезнет из списков и отчётов, но её можно будет восстановить из раздела «Корзина». Связанные сделки, задачи и переписка сохранятся.
        </p>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button class="btn btn-ghost" id="cancel-del-lead">Отмена</button>
          <button class="btn btn-primary" style="background: #dc2626; border-color: #dc2626; color: #fff;" id="confirm-del-lead">Переместить в корзину</button>
        </div>
      `, (modalEl) => {
        modalEl.querySelector('#cancel-del-lead').addEventListener('click', () => ctx.closeModal());
        modalEl.querySelector('#confirm-del-lead').addEventListener('click', async () => {
          try {
            await api(`/api/leads/${lead.id}`, { method: 'DELETE' });
            ctx.closeModal();
            ctx.toast('Заявка перемещена в корзину');
            ctx.refresh();
          } catch (err) {
            ctx.toast(err.message, true);
          }
        });
      });
    });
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
