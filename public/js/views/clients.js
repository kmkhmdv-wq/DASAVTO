import { api, escapeHtml, formatMoney, formatDateTime, buildWhatsAppUrl } from '../api.js';
import { icon } from '../icons.js';

export async function renderClients(container, ctx) {
  const filters = ctx.state.clientFilters || { q: '', body_type: 'all' };
  const qs = new URLSearchParams(filters).toString();
  const [{ clients }, { employees }] = await Promise.all([
    api(`/api/clients?${qs}`),
    api('/api/employees')
  ]);

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">База покупателей • г. Астана</div>
        <h1 class="page-title">Клиенты</h1>
      </div>
      <button class="btn btn-primary" id="btn-add-client">${icon('plus', 15)} Новый клиент</button>
    </div>

    <div class="toolbar">
      <input id="client-search" class="input" placeholder="Поиск по имени, телефону, авто..." value="${escapeHtml(filters.q)}">
      <select id="client-body" class="select">
        <option value="all" ${filters.body_type === 'all' ? 'selected' : ''}>Любой кузов</option>
        ${['Седан', 'Минивэн', 'Кроссовер', 'Другое'].map((b) =>
          `<option value="${b}" ${filters.body_type === b ? 'selected' : ''}>${b}</option>`
        ).join('')}
      </select>
    </div>

    <div class="table-wrap">
      <table class="crm-table">
        <thead>
          <tr>
            <th>Клиент</th>
            <th>Контакты / Канал</th>
            <th>Авто и условия</th>
            <th>Кредитная история</th>
            <th>Активность</th>
            <th>Менеджер</th>
          </tr>
        </thead>
        <tbody>
          ${clients.length === 0 ? '<tr><td colspan="6" style="color: var(--text-muted);">Клиенты не найдены</td></tr>' : clients.map((c) => `
            <tr>
              <td>
                <button class="link-btn" data-open-client="${c.id}" style="font-size: 14px;">${escapeHtml(c.full_name)}</button>
                <div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">${escapeHtml(c.city)}</div>
              </td>
              <td>
                <div>${escapeHtml(c.phone || '—')}</div>
                <div style="font-size: 12px; color: var(--text-muted);">
                  ${escapeHtml(c.source_channel)}
                  ${c.instagram_handle ? ' • IG: @' + escapeHtml(c.instagram_handle) : ''}
                  ${c.telegram_username ? ' • TG: @' + escapeHtml(c.telegram_username) : ''}
                </div>
              </td>
              <td>
                <div style="font-weight: 600;">${escapeHtml(c.preferred_car || 'По запросу')}</div>
                <div style="font-size: 12px; color: var(--text-secondary);">${escapeHtml(c.body_type)} • ${escapeHtml(c.car_condition)}</div>
              </td>
              <td>
                <span class="pill">${escapeHtml(c.down_payment_ready)}</span>
                <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">${escapeHtml(c.credit_history)}</div>
              </td>
              <td>
                <div style="font-size: 12px;">Сделок: <strong>${c.deals_count}</strong></div>
                <div style="font-size: 12px; color: var(--text-secondary);">Задач: ${c.open_tasks_count} • Сообщений: ${c.comms_count}</div>
              </td>
              <td>
                <div style="font-size: 13px;">${escapeHtml(c.manager_name || '—')}</div>
                <button class="btn btn-ghost btn-sm" style="margin-top: 6px;" data-open-client="${c.id}">Открыть карточку</button>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  const applyFilter = () => {
    ctx.state.clientFilters = {
      q: container.querySelector('#client-search').value,
      body_type: container.querySelector('#client-body').value
    };
    ctx.refresh();
  };
  let t;
  container.querySelector('#client-search').addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(applyFilter, 260);
  });
  container.querySelector('#client-body').addEventListener('change', applyFilter);

  container.querySelectorAll('[data-open-client]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.openClientDrawer(Number(btn.dataset.openClient)));
  });

  container.querySelector('#btn-add-client').addEventListener('click', () => {
    ctx.openModal('Новый клиент', `
      <form id="create-client-form">
        <div class="grid-2">
          <div class="field">
            <label>ФИО клиента</label>
            <input name="full_name" class="input" required placeholder="Например: Серик Ахметов">
          </div>
          <div class="field">
            <label>Телефон</label>
            <input name="phone" class="input" required placeholder="+7 776 000 00 00">
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>Instagram</label>
            <input name="instagram_handle" class="input" placeholder="@username">
          </div>
          <div class="field">
            <label>Telegram</label>
            <input name="telegram_username" class="input" placeholder="@username">
          </div>
        </div>
        <div class="field">
          <label>Интересующий автомобиль</label>
          <input name="preferred_car" class="input" placeholder="Например: Toyota Alphard 2020">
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
            <label>ПВ</label>
            <select name="down_payment_ready" class="select">
              <option value="Без ПВ">Без ПВ</option>
              <option value="Есть ПВ">Есть ПВ</option>
            </select>
          </div>
          <div class="field">
            <label>Кредитная история</label>
            <select name="credit_history" class="select">
              <option value="Хорошая">Хорошая</option>
              <option value="Сложная / просрочки">Сложная / просрочки</option>
              <option value="Отсутствует">Отсутствует</option>
            </select>
          </div>
        </div>
        <div class="field">
          <label>Ответственный</label>
          <select name="assigned_manager_id" class="select" ${ctx.user.role === 'manager' ? 'disabled' : ''}>
            ${employees.filter((e) => e.is_active).map((e) =>
              `<option value="${e.id}" ${e.id === ctx.user.id ? 'selected' : ''}>${escapeHtml(e.name)}</option>`
            ).join('')}
          </select>
        </div>
        <div class="field">
          <label>Заметка</label>
          <textarea name="notes" class="textarea"></textarea>
        </div>
        <div style="display: flex; justify-content: flex-end; gap: 10px;">
          <button type="button" class="btn btn-ghost" id="cancel-c">Отмена</button>
          <button type="submit" class="btn btn-primary">Сохранить клиента</button>
        </div>
      </form>
    `, (modalEl) => {
      modalEl.querySelector('#cancel-c').addEventListener('click', () => ctx.closeModal());
      modalEl.querySelector('#create-client-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const body = Object.fromEntries(new FormData(e.target).entries());
        const res = await api('/api/clients', { method: 'POST', body });
        ctx.closeModal();
        ctx.toast('Карточка клиента создана');
        ctx.refresh();
        ctx.openClientDrawer(res.client.id);
      });
    });
  });
}

export async function renderClientDrawer(clientId, drawerRoot, ctx) {
  const data = await api(`/api/clients/${clientId}`);
  const { client, communications, deals, tasks } = data;

  drawerRoot.innerHTML = `
    <div class="overlay" id="client-drawer-overlay">
      <aside class="drawer" role="dialog" aria-label="Карточка клиента">
        <div class="drawer-head">
          <div>
            <div class="eyebrow">Карточка клиента #${client.id} • ${escapeHtml(client.source_channel)}</div>
            <h2 style="margin: 2px 0 0 0; font-size: 20px;">${escapeHtml(client.full_name)}</h2>
          </div>
          <button class="btn btn-ghost btn-sm" id="close-client-drawer">${icon('close', 16)}</button>
        </div>

        <div class="drawer-body">
          <div class="card" style="margin-bottom: 16px;">
            <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap;">
              <div>
                <div style="font-size: 16px; font-weight: 700;">${escapeHtml(client.phone || 'Телефон не указан')}</div>
                <div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px; display: flex; gap: 10px; flex-wrap: wrap;">
                  ${(client.whatsapp || client.phone) ? `<a class="social-link" href="${buildWhatsAppUrl(client.whatsapp || client.phone)}" target="_blank" rel="noopener noreferrer">Открыть WhatsApp</a>` : ''}
                  ${client.instagram_handle ? `<a class="social-link" href="https://www.instagram.com/${encodeURIComponent(client.instagram_handle.replace(/^@+/, ''))}" target="_blank" rel="noopener noreferrer">IG: @${escapeHtml(client.instagram_handle.replace(/^@+/, ''))}</a>` : ''}
                  ${client.telegram_username ? `<a class="social-link" href="https://t.me/${encodeURIComponent(client.telegram_username.replace(/^@+/, ''))}" target="_blank" rel="noopener noreferrer">TG: @${escapeHtml(client.telegram_username.replace(/^@+/, ''))}</a>` : ''}
                </div>
              </div>
              <div style="display: flex; gap: 6px;">
                <span class="pill pill-solid">${escapeHtml(client.down_payment_ready)}</span>
                <span class="pill">${escapeHtml(client.credit_history)}</span>
              </div>
            </div>

            <form id="drawer-client-edit" style="margin-top: 14px; padding-top: 14px; border-top: 1px solid var(--border-subtle);">
              <div class="grid-2">
                <div class="field">
                  <label>Интересующее авто</label>
                  <input name="preferred_car" class="input" value="${escapeHtml(client.preferred_car)}">
                </div>
                <div class="field">
                  <label>Кредитная история</label>
                  <select name="credit_history" class="select">
                    ${['Хорошая', 'Сложная / просрочки', 'Отсутствует', 'Не указана'].map((opt) =>
                      `<option value="${opt}" ${client.credit_history === opt ? 'selected' : ''}>${opt}</option>`
                    ).join('')}
                  </select>
                </div>
              </div>
              <div class="field">
                <label>Заметки менеджера</label>
                <textarea name="notes" class="textarea" style="min-height: 60px;">${escapeHtml(client.notes)}</textarea>
              </div>
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <span style="font-size: 12px; color: var(--text-muted);">Менеджер: ${escapeHtml(client.manager_name || 'Не назначен')}</span>
                <button type="submit" class="btn btn-secondary btn-sm">Сохранить профиль</button>
              </div>
            </form>
          </div>

          <div style="display: flex; gap: 8px; margin-bottom: 16px; flex-wrap: wrap;">
            <button class="btn btn-primary btn-sm" id="drawer-add-task">${icon('checkSquare', 14)} Задача / Звонок</button>
            <button class="btn btn-secondary btn-sm" id="drawer-add-deal">${icon('briefcase', 14)} Новая сделка</button>
          </div>

          <div style="margin-bottom: 18px;">
            <div class="eyebrow" style="margin-bottom: 8px;">Сделки клиента (${deals.length})</div>
            ${deals.length === 0 ? '<div style="font-size: 13px; color: var(--text-muted);">Сделок пока нет</div>' : deals.map((d) => `
              <div class="timeline-item" style="margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                  <div style="font-weight: 600;">${escapeHtml(d.title)}</div>
                  <div style="font-size: 12px; color: var(--text-secondary);">${formatMoney(d.price_kzt)} • ${d.no_down_payment ? 'Без ПВ' : 'С ПВ'}</div>
                </div>
                <span class="pill ${d.outcome === 'won' ? 'pill-solid' : ''}">${escapeHtml(d.stage)}</span>
              </div>
            `).join('')}
          </div>

          <div style="margin-bottom: 18px;">
            <div class="eyebrow" style="margin-bottom: 8px;">Задачи по клиенту (${tasks.length})</div>
            ${tasks.length === 0 ? '<div style="font-size: 13px; color: var(--text-muted);">Задач нет</div>' : tasks.map((t) => `
              <div class="timeline-item" style="margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                  <div style="font-weight: 600; ${t.status === 'completed' ? 'text-decoration: line-through; color: var(--text-muted);' : ''}">${escapeHtml(t.title)}</div>
                  <div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(t.task_type)} • ${formatDateTime(t.due_at)}</div>
                </div>
                ${t.status === 'pending'
                  ? `<button class="btn btn-secondary btn-sm" data-drawer-complete-task="${t.id}">Выполнить</button>`
                  : '<span class="pill pill-muted">Выполнена</span>'}
              </div>
            `).join('')}
          </div>

          <div>
            <div class="eyebrow" style="margin-bottom: 8px;">История общения и переговоров (${communications.length})</div>
            <form id="drawer-comm-form" class="card" style="margin-bottom: 12px; padding: 12px;">
              <div style="display: flex; gap: 8px; margin-bottom: 8px;">
                <select name="channel" class="select" style="width: auto;">
                  <option value="Телефон">Телефон (звонок)</option>
                  <option value="WhatsApp">WhatsApp</option>
                  <option value="Instagram">Instagram Direct</option>
                  <option value="Telegram">Telegram</option>
                  <option value="Салон">Встреча (Акмешит 15а)</option>
                </select>
                <select name="direction" class="select" style="width: auto;">
                  <option value="outbound">Исходящее</option>
                  <option value="inbound">Входящее от клиента</option>
                </select>
              </div>
              <div style="display: flex; gap: 8px;">
                <input name="content" class="input" placeholder="Итог звонка или сообщение клиенту..." required>
                <button type="submit" class="btn btn-primary btn-sm">Записать</button>
              </div>
            </form>

            <div class="timeline">
              ${communications.map((cm) => `
                <div class="timeline-item ${cm.direction}">
                  <div style="display: flex; justify-content: space-between; font-size: 11px; color: var(--text-muted); margin-bottom: 4px;">
                    <span>${escapeHtml(cm.channel)} • ${cm.direction === 'inbound' ? 'Входящее' : cm.direction === 'outbound' ? 'Менеджер: ' + escapeHtml(cm.author_name || '') : 'Система'}</span>
                    <span>${formatDateTime(cm.created_at)}</span>
                  </div>
                  <div style="font-size: 13px;">${escapeHtml(cm.content)}</div>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      </aside>
    </div>
  `;

  const close = () => { drawerRoot.innerHTML = ''; };
  drawerRoot.querySelector('#close-client-drawer').addEventListener('click', close);
  drawerRoot.querySelector('#client-drawer-overlay').addEventListener('click', (e) => {
    if (e.target.id === 'client-drawer-overlay') close();
  });

  drawerRoot.querySelector('#drawer-client-edit').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target).entries());
    await api(`/api/clients/${client.id}`, { method: 'PATCH', body });
    ctx.toast('Данные клиента обновлены');
    ctx.refresh();
  });

  drawerRoot.querySelector('#drawer-comm-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target).entries());
    await api(`/api/clients/${client.id}/communications`, { method: 'POST', body });
    ctx.toast('Запись добавлена в историю общения');
    await renderClientDrawer(client.id, drawerRoot, ctx);
  });

  drawerRoot.querySelectorAll('[data-drawer-complete-task]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/tasks/${btn.dataset.drawerCompleteTask}`, { method: 'PATCH', body: { status: 'completed' } });
      ctx.toast('Задача выполнена');
      await renderClientDrawer(client.id, drawerRoot, ctx);
      ctx.refresh();
    });
  });

  drawerRoot.querySelector('#drawer-add-task').addEventListener('click', () => {
    ctx.openNewTaskModal({ client_id: client.id });
  });
  drawerRoot.querySelector('#drawer-add-deal').addEventListener('click', () => {
    ctx.openNewDealModal({ client_id: client.id });
  });
}
