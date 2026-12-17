import { api, escapeHtml, formatDateTime } from '../api.js';
import { icon } from '../icons.js';

export async function renderTasks(container, ctx) {
  const activeTab = ctx.state.taskFilter || 'pending';
  const [{ tasks: allTasks }] = await Promise.all([api('/api/tasks?filter=all')]);

  const overdueCount = allTasks.filter((t) => t.is_overdue).length;
  const pendingCount = allTasks.filter((t) => t.status === 'pending').length;
  const completedCount = allTasks.filter((t) => t.status === 'completed').length;

  const visibleTasks = allTasks.filter((t) => {
    if (activeTab === 'overdue') return t.is_overdue;
    if (activeTab === 'pending') return t.status === 'pending';
    if (activeTab === 'completed') return t.status === 'completed';
    return true;
  });

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">Звонки, показы авто и заявки на кредит</div>
        <h1 class="page-title">Задачи</h1>
      </div>
      <div style="display: flex; gap: 8px;">
        <button class="btn btn-secondary" id="open-cal-btn">${icon('calendar', 15)} Календарь</button>
        <button class="btn btn-primary" id="btn-add-task">${icon('plus', 15)} Новая задача</button>
      </div>
    </div>

    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 18px; flex-wrap: wrap; gap: 12px;">
      <div class="tabs">
        <button class="tab-btn ${activeTab === 'pending' ? 'active' : ''}" data-task-tab="pending">Актуальные (${pendingCount})</button>
        <button class="tab-btn ${activeTab === 'overdue' ? 'active' : ''}" data-task-tab="overdue">Просроченные задачи (${overdueCount})</button>
        <button class="tab-btn ${activeTab === 'completed' ? 'active' : ''}" data-task-tab="completed">Выполненные задачи (${completedCount})</button>
        <button class="tab-btn ${activeTab === 'all' ? 'active' : ''}" data-task-tab="all">Все (${allTasks.length})</button>
      </div>
    </div>

    <div class="table-wrap">
      <table class="crm-table">
        <thead>
          <tr>
            <th>Статус</th>
            <th>Задача</th>
            <th>Дата и время</th>
            <th>Клиент / Сделка</th>
            <th>Ответственный</th>
            <th>Действие</th>
          </tr>
        </thead>
        <tbody>
          ${visibleTasks.length === 0 ? '<tr><td colspan="6" style="color: var(--text-muted);">Задач в этой категории нет</td></tr>' : visibleTasks.map((t) => `
            <tr>
              <td>
                ${t.status === 'completed'
                  ? '<span class="pill pill-muted">Выполнена</span>'
                  : t.is_overdue
                    ? '<span class="pill pill-solid">Просрочена</span>'
                    : '<span class="pill pill-dashed">В плане</span>'}
              </td>
              <td>
                <div style="font-weight: 700; ${t.status === 'completed' ? 'text-decoration: line-through; color: var(--text-muted);' : ''}">
                  ${escapeHtml(t.title)}
                </div>
                <div style="font-size: 12px; color: var(--text-secondary); margin-top: 2px;">
                  ${escapeHtml(t.task_type)}${t.description ? ' • ' + escapeHtml(t.description) : ''}
                </div>
              </td>
              <td>
                <div style="font-weight: 600;">${formatDateTime(t.due_at)}</div>
                ${t.priority === 'high' ? '<span class="pill" style="margin-top: 4px;">Высокий приоритет</span>' : ''}
              </td>
              <td>
                ${t.client_id
                  ? `<button class="link-btn" data-open-client="${t.client_id}">${escapeHtml(t.client_name)}</button>`
                  : '<span style="color: var(--text-muted);">—</span>'}
                ${t.deal_title ? `<div style="font-size: 12px; color: var(--text-muted); margin-top: 2px;">${escapeHtml(t.deal_title)}</div>` : ''}
              </td>
              <td>${escapeHtml(t.manager_name || '—')}</td>
              <td>
                <div style="display: flex; gap: 6px;">
                  <button class="btn ${t.status === 'completed' ? 'btn-ghost' : 'btn-primary'} btn-sm" data-toggle-task="${t.id}" data-next="${t.status === 'completed' ? 'pending' : 'completed'}">
                    ${t.status === 'completed' ? 'Вернуть' : 'Выполнено'}
                  </button>
                  <button class="btn btn-ghost btn-sm" data-del-task="${t.id}">Удалить</button>
                </div>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  container.querySelectorAll('[data-task-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      ctx.state.taskFilter = btn.dataset.taskTab;
      ctx.refresh();
    });
  });

  container.querySelector('#open-cal-btn').addEventListener('click', () => ctx.navigate('calendar'));
  container.querySelector('#btn-add-task').addEventListener('click', () => ctx.openNewTaskModal());
  container.querySelectorAll('[data-open-client]').forEach((b) => {
    b.addEventListener('click', () => ctx.openClientDrawer(Number(b.dataset.openClient)));
  });

  container.querySelectorAll('[data-toggle-task]').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/tasks/${b.dataset.toggleTask}`, {
        method: 'PATCH',
        body: { status: b.dataset.next }
      });
      ctx.toast(b.dataset.next === 'completed' ? 'Задача отмечена выполненной' : 'Задача возвращена в работу');
      ctx.refresh();
    });
  });

  container.querySelectorAll('[data-del-task]').forEach((b) => {
    b.addEventListener('click', async () => {
      await api(`/api/tasks/${b.dataset.delTask}`, { method: 'DELETE' });
      ctx.toast('Задача удалена');
      ctx.refresh();
    });
  });
}

export async function renderCalendar(container, ctx) {
  const { tasks } = await api('/api/tasks?filter=all');
  const now = new Date();
  if (!ctx.state.calYear) {
    ctx.state.calYear = now.getFullYear();
    ctx.state.calMonth = now.getMonth();
  }
  const pad = (n) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  if (!ctx.state.calSelectedDate) ctx.state.calSelectedDate = todayStr;

  const year = ctx.state.calYear;
  const month = ctx.state.calMonth;
  const monthNames = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

  const firstDay = new Date(year, month, 1);
  const startOffset = (firstDay.getDay() + 6) % 7; // Monday = 0
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const tasksByDate = {};
  for (const t of tasks) {
    const dKey = String(t.due_at || '').slice(0, 10);
    if (!tasksByDate[dKey]) tasksByDate[dKey] = [];
    tasksByDate[dKey].push(t);
  }

  const cells = [];
  for (let i = 0; i < startOffset; i++) {
    cells.push({ muted: true, day: '' });
  }
  for (let d = 1; d <= daysInMonth; d++) {
    const dateKey = `${year}-${pad(month + 1)}-${pad(d)}`;
    cells.push({ muted: false, day: d, dateKey, items: tasksByDate[dateKey] || [] });
  }
  while (cells.length % 7 !== 0) {
    cells.push({ muted: true, day: '' });
  }

  const selectedDayTasks = (tasksByDate[ctx.state.calSelectedDate] || []).sort((a, b) => a.due_at.localeCompare(b.due_at));

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">Планирование звонков и показов авто</div>
        <h1 class="page-title">Календарь</h1>
      </div>
      <div style="display: flex; gap: 8px; align-items: center;">
        <button class="btn btn-secondary btn-sm" id="cal-prev">&larr;</button>
        <strong style="min-width: 140px; text-align: center;">${monthNames[month]} ${year}</strong>
        <button class="btn btn-secondary btn-sm" id="cal-next">&rarr;</button>
        <button class="btn btn-primary btn-sm" id="cal-add-task">${icon('plus', 14)} Задача на ${ctx.state.calSelectedDate}</button>
      </div>
    </div>

    <div class="grid-asymmetric">
      <div class="card" style="padding: 0; overflow: hidden;">
        <div class="calendar-grid">
          ${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((wd) => `<div class="cal-head-cell">${wd}</div>`).join('')}
          ${cells.map((c) => {
            if (c.muted) return '<div class="cal-cell muted"></div>';
            const isSel = c.dateKey === ctx.state.calSelectedDate;
            const isToday = c.dateKey === todayStr;
            return `
              <div class="cal-cell ${isSel ? 'selected' : ''}" data-cal-date="${c.dateKey}">
                <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                  <strong style="${isToday ? 'background: #fff; color: #0A0A0E; padding: 1px 6px; border-radius: 4px;' : ''}">${c.day}</strong>
                  ${c.items.length ? `<span class="pill" style="padding: 1px 6px; font-size: 10px;">${c.items.length}</span>` : ''}
                </div>
                <div style="display: flex; flex-direction: column; gap: 3px;">
                  ${c.items.slice(0, 2).map((t) => `
                    <div style="font-size: 11px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 2px 4px; border-radius: 3px; border: 1px solid var(--border-subtle); ${t.status === 'completed' ? 'opacity: 0.45; text-decoration: line-through;' : ''}">
                      ${escapeHtml(t.due_at.slice(11, 16))} ${escapeHtml(t.title)}
                    </div>
                  `).join('')}
                  ${c.items.length > 2 ? `<div style="font-size: 10px; color: var(--text-muted);">+ ещё ${c.items.length - 2}</div>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="card">
        <div class="eyebrow">Расписание на выбранную дату</div>
        <h2 style="margin: 4px 0 14px 0; font-size: 18px;">${ctx.state.calSelectedDate}</h2>
        <div style="display: flex; flex-direction: column; gap: 10px;">
          ${selectedDayTasks.length === 0 ? '<div style="color: var(--text-muted);">На этот день задач нет. Нажмите кнопку выше, чтобы запланировать звонок или показ авто.</div>' : selectedDayTasks.map((t) => `
            <div class="timeline-item">
              <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
                <span class="pill ${t.is_overdue ? 'pill-solid' : ''}">${escapeHtml(t.due_at.slice(11, 16))} • ${escapeHtml(t.task_type)}</span>
                ${t.status === 'completed'
                  ? '<span class="pill pill-muted">Выполнена</span>'
                  : `<button class="btn btn-primary btn-sm" data-cal-complete="${t.id}">Выполнено</button>`}
              </div>
              <div style="font-weight: 700; ${t.status === 'completed' ? 'text-decoration: line-through; color: var(--text-muted);' : ''}">${escapeHtml(t.title)}</div>
              ${t.description ? `<div style="font-size: 12px; color: var(--text-secondary); margin-top: 4px;">${escapeHtml(t.description)}</div>` : ''}
              ${t.client_id ? `<div style="margin-top: 6px;"><button class="link-btn" style="font-size: 12px;" data-open-client="${t.client_id}">${escapeHtml(t.client_name)}</button></div>` : ''}
            </div>
          `).join('')}
        </div>
      </div>
    </div>
  `;

  container.querySelector('#cal-prev').addEventListener('click', () => {
    if (ctx.state.calMonth === 0) {
      ctx.state.calMonth = 11;
      ctx.state.calYear -= 1;
    } else {
      ctx.state.calMonth -= 1;
    }
    ctx.refresh();
  });
  container.querySelector('#cal-next').addEventListener('click', () => {
    if (ctx.state.calMonth === 11) {
      ctx.state.calMonth = 0;
      ctx.state.calYear += 1;
    } else {
      ctx.state.calMonth += 1;
    }
    ctx.refresh();
  });

  container.querySelectorAll('[data-cal-date]').forEach((cell) => {
    cell.addEventListener('click', () => {
      ctx.state.calSelectedDate = cell.dataset.calDate;
      ctx.refresh();
    });
  });

  container.querySelector('#cal-add-task').addEventListener('click', () => {
    ctx.openNewTaskModal({ due_at: `${ctx.state.calSelectedDate}T12:00` });
  });

  container.querySelectorAll('[data-cal-complete]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await api(`/api/tasks/${btn.dataset.calComplete}`, { method: 'PATCH', body: { status: 'completed' } });
      ctx.toast('Задача выполнена');
      ctx.refresh();
    });
  });

  container.querySelectorAll('[data-open-client]').forEach((btn) => {
    btn.addEventListener('click', () => ctx.openClientDrawer(Number(btn.dataset.openClient)));
  });
}
