import { api, escapeHtml, formatMoney, formatDateTime, SOCIAL_LINKS } from '../api.js';
import { icon } from '../icons.js';

export async function renderDashboard(container, ctx) {
  const data = await api('/api/dashboard');
  const { kpis, recent_leads, urgent_tasks, channels } = data;
  const maxChannel = Math.max(1, ...channels.map((c) => c.cnt));

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">DAS AVTO.KZ • г. Астана, ул. Акмешит 15а, 3 этаж</div>
        <h1 class="page-title">Главная панель</h1>
      </div>
      <div style="display: flex; gap: 8px; flex-wrap: wrap;">
        <button class="btn btn-primary" id="dash-new-lead">${icon('plus', 15)} Новая заявка</button>
        <button class="btn btn-secondary" id="dash-new-task">${icon('checkSquare', 15)} Поставить задачу</button>
        <a class="btn btn-ghost" href="/apply" target="_blank">${icon('external', 15)} Форма сайта</a>
        <a class="btn btn-ghost" href="${SOCIAL_LINKS.whatsapp}" target="_blank" rel="noopener noreferrer">WhatsApp</a>
        <a class="btn btn-ghost" href="${SOCIAL_LINKS.instagram}" target="_blank" rel="noopener noreferrer">Instagram</a>
        <a class="btn btn-ghost" href="${SOCIAL_LINKS.tiktok}" target="_blank" rel="noopener noreferrer">TikTok</a>
      </div>
    </div>

    <div class="grid-asymmetric">
      <div style="display: flex; flex-direction: column; gap: 20px;">
        <div class="card card-hero">
          <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; flex-wrap: wrap;">
            <div>
              <div class="eyebrow">Активная воронка продаж</div>
              <div class="kpi-big">${formatMoney(kpis.active_deals_sum)}</div>
              <div style="color: var(--text-secondary);">В работе сейчас: <strong>${kpis.active_deals_count}</strong> сделок • Клиентов в базе: <strong>${kpis.clients_count}</strong></div>
            </div>
            <div style="text-align: right;">
              <div class="eyebrow">Успешные выдачи</div>
              <div class="kpi-med">${formatMoney(kpis.won_deals_sum)}</div>
              <div style="color: var(--text-secondary);">${kpis.won_deals_count} завершённых сделок</div>
            </div>
          </div>
          <div class="grid-3" style="margin-top: 22px; padding-top: 18px; border-top: 1px solid var(--border-subtle);">
            <div>
              <div class="eyebrow">Новые заявки</div>
              <div class="kpi-med">${kpis.new_leads_count}</div>
              <button class="link-btn" data-nav="leads" style="font-size: 12px;">Перейти к заявкам</button>
            </div>
            <div>
              <div class="eyebrow">Дубликаты к проверке</div>
              <div class="kpi-med">${kpis.duplicate_leads_count}</div>
              <button class="link-btn" data-nav="leads" style="font-size: 12px;">Объединить карточки</button>
            </div>
            <div>
              <div class="eyebrow">Просроченные задачи</div>
              <div class="kpi-med">${kpis.overdue_tasks_count}</div>
              <button class="link-btn" data-nav="tasks" style="font-size: 12px;">Открыть задачи</button>
            </div>
          </div>
        </div>

        <div class="card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px;">
            <div>
              <div class="eyebrow">Входящий поток</div>
              <h2 style="margin: 2px 0 0 0; font-size: 17px;">Последние заявки</h2>
            </div>
            <button class="btn btn-ghost btn-sm" data-nav="leads">Все заявки</button>
          </div>
          <div class="table-wrap">
            <table class="crm-table">
              <thead>
                <tr>
                  <th>Канал</th>
                  <th>Клиент</th>
                  <th>Авто / Условия</th>
                  <th>Статус</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                ${recent_leads.length === 0 ? '<tr><td colspan="5" style="color: var(--text-muted);">Заявок пока нет</td></tr>' : recent_leads.map((l) => `
                  <tr>
                    <td><span class="pill">${escapeHtml(l.channel)}</span></td>
                    <td>
                      <div style="font-weight: 600;">${escapeHtml(l.contact_name)}</div>
                      <div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(l.phone || l.instagram_handle || l.telegram_username || '—')}</div>
                    </td>
                    <td>
                      <div>${escapeHtml(l.car_interest || l.body_type)}</div>
                      <div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(l.down_payment_type)}</div>
                    </td>
                    <td>
                      ${l.status === 'duplicate_pending'
                        ? '<span class="pill pill-solid">Дубль</span>'
                        : `<span class="pill">${escapeHtml(l.status)}</span>`}
                    </td>
                    <td style="text-align: right;">
                      ${l.client_id || l.duplicate_of_client_id
                        ? `<button class="btn btn-ghost btn-sm" data-open-client="${l.client_id || l.duplicate_of_client_id}">Карточка</button>`
                        : `<button class="btn btn-ghost btn-sm" data-nav="leads">Обработать</button>`}
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div style="display: flex; flex-direction: column; gap: 20px;">
        <div class="card">
          <div class="eyebrow">Контроль дисциплины</div>
          <h2 style="margin: 2px 0 14px 0; font-size: 17px;">Ближайшие и просроченные задачи</h2>
          <div style="display: flex; flex-direction: column; gap: 10px;">
            ${urgent_tasks.length === 0 ? '<div style="color: var(--text-muted);">Активных задач нет</div>' : urgent_tasks.map((t) => `
              <div class="timeline-item" style="display: flex; justify-content: space-between; align-items: flex-start; gap: 10px;">
                <div>
                  <div style="display: flex; align-items: center; gap: 6px; margin-bottom: 4px;">
                    ${t.is_overdue ? '<span class="pill pill-solid">Просрочено</span>' : '<span class="pill">' + escapeHtml(t.task_type) + '</span>'}
                    <span style="font-size: 12px; color: var(--text-muted);">${formatDateTime(t.due_at)}</span>
                  </div>
                  <div style="font-weight: 600;">${escapeHtml(t.title)}</div>
                  ${t.client_name ? `<button class="link-btn" style="font-size: 12px; margin-top: 4px;" data-open-client="${t.client_id}">${escapeHtml(t.client_name)}</button>` : ''}
                </div>
                <button class="btn btn-secondary btn-sm" data-complete-task="${t.id}">Готово</button>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="card">
          <div class="eyebrow">Источники трафика</div>
          <h2 style="margin: 2px 0 14px 0; font-size: 17px;">Заявки по каналам</h2>
          <div style="display: flex; flex-direction: column; gap: 12px;">
            ${channels.map((ch) => {
              const pct = Math.round((ch.cnt / maxChannel) * 100);
              return `
                <div>
                  <div style="display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px;">
                    <span>${escapeHtml(ch.channel)}</span>
                    <strong>${ch.cnt}</strong>
                  </div>
                  <div style="height: 6px; background: var(--bg-root); border: 1px solid var(--border-subtle); border-radius: 3px; overflow: hidden;">
                    <div style="width: ${pct}%; height: 100%; background: #FFFFFF;"></div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    </div>
  `;

  container.querySelector('#dash-new-lead')?.addEventListener('click', () => ctx.openNewLeadModal());
  container.querySelector('#dash-new-task')?.addEventListener('click', () => ctx.openNewTaskModal());
  container.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', () => ctx.navigate(el.dataset.nav));
  });
  container.querySelectorAll('[data-open-client]').forEach((el) => {
    el.addEventListener('click', () => ctx.openClientDrawer(Number(el.dataset.openClient)));
  });
  container.querySelectorAll('[data-complete-task]').forEach((el) => {
    el.addEventListener('click', async () => {
      await api(`/api/tasks/${el.dataset.completeTask}`, { method: 'PATCH', body: { status: 'completed' } });
      ctx.toast('Задача отмечена выполненной');
      ctx.refresh();
    });
  });
}

export async function renderAnalytics(container, ctx) {
  const data = await api('/api/analytics');
  const maxFunnel = Math.max(1, ...data.funnel.map((f) => f.count));
  const maxChan = Math.max(1, ...data.by_channel.map((c) => c.leads_count));

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">Метрики и эффективность</div>
        <h1 class="page-title">Аналитика автосалона</h1>
      </div>
    </div>

    <div class="grid-asymmetric">
      <div class="card">
        <div class="eyebrow">Конверсия сделок</div>
        <h2 style="margin: 2px 0 18px 0; font-size: 17px;">Воронка по этапам (количество и объём ₸)</h2>
        <div style="display: flex; flex-direction: column; gap: 12px;">
          ${data.funnel.map((f) => {
            const w = Math.max(4, Math.round((f.count / maxFunnel) * 100));
            return `
              <div>
                <div style="display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 5px;">
                  <span>${escapeHtml(f.label)}</span>
                  <span><strong>${f.count}</strong> • ${formatMoney(f.sum_kzt)}</span>
                </div>
                <svg width="100%" height="10" preserveAspectRatio="none" style="display: block; background: var(--bg-root); border-radius: 4px; border: 1px solid var(--border-subtle);">
                  <rect x="0" y="0" width="${w}%" height="10" fill="${f.key === 'lost' ? '#52525B' : '#FFFFFF'}"></rect>
                </svg>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="card">
        <div class="eyebrow">Спрос и финансирование</div>
        <h2 style="margin: 2px 0 14px 0; font-size: 17px;">Типы кузова и автокредит</h2>
        <div style="display: flex; flex-direction: column; gap: 10px; margin-bottom: 20px;">
          ${data.by_body_type.map((b) => `
            <div style="display: flex; justify-content: space-between; padding: 8px 10px; background: var(--bg-root); border: 1px solid var(--border-subtle); border-radius: 6px;">
              <span>${escapeHtml(b.body_type)}</span>
              <strong>${b.cnt} сделок (${formatMoney(b.total_kzt)})</strong>
            </div>
          `).join('')}
        </div>
        <div class="eyebrow" style="margin-bottom: 8px;">Первоначальный взнос</div>
        <div style="display: flex; flex-direction: column; gap: 8px;">
          ${data.by_financing.map((f) => `
            <div style="display: flex; justify-content: space-between; font-size: 13px;">
              <span style="color: var(--text-secondary);">${escapeHtml(f.label)}</span>
              <strong>${f.cnt}</strong>
            </div>
          `).join('')}
        </div>
      </div>
    </div>

    <div class="grid-2" style="margin-top: 20px;">
      <div class="card">
        <div class="eyebrow">Каналы привлечения</div>
        <h2 style="margin: 2px 0 14px 0; font-size: 17px;">Заявки и конверсия в сделки</h2>
        <div style="display: flex; flex-direction: column; gap: 12px;">
          ${data.by_channel.map((c) => {
            const conv = c.leads_count ? Math.round((c.converted_count / c.leads_count) * 100) : 0;
            const w = Math.round((c.leads_count / maxChan) * 100);
            return `
              <div>
                <div style="display: flex; justify-content: space-between; font-size: 13px; margin-bottom: 4px;">
                  <span>${escapeHtml(c.channel)}</span>
                  <span>Заявок: <strong>${c.leads_count}</strong> • В сделках: <strong>${c.converted_count}</strong> (${conv}%)</span>
                </div>
                <div style="height: 8px; background: var(--bg-root); border: 1px solid var(--border-subtle); border-radius: 4px; overflow: hidden;">
                  <div style="width: ${w}%; height: 100%; background: #FFFFFF;"></div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="card">
        <div class="eyebrow">Причины отказов</div>
        <h2 style="margin: 2px 0 14px 0; font-size: 17px;">Неуспешные сделки</h2>
        ${data.loss_reasons.length === 0
          ? '<div style="color: var(--text-muted);">Неуспешных сделок не зафиксировано</div>'
          : data.loss_reasons.map((r) => `
            <div style="display: flex; justify-content: space-between; padding: 10px 0; border-bottom: 1px solid var(--border-subtle);">
              <span>${escapeHtml(r.reason)}</span>
              <span class="pill">${r.cnt}</span>
            </div>
          `).join('')}
      </div>
    </div>

    <div class="card" style="margin-top: 20px;">
      <div class="eyebrow">Команда продаж</div>
      <h2 style="margin: 2px 0 14px 0; font-size: 17px;">Эффективность сотрудников</h2>
      <div class="table-wrap">
        <table class="crm-table">
          <thead>
            <tr>
              <th>Сотрудник</th>
              <th>Роль</th>
              <th>Заявки</th>
              <th>В работе</th>
              <th>Успешные</th>
              <th>Неуспешные</th>
              <th>Выручка (выдачи)</th>
              <th>Просрочено задач</th>
            </tr>
          </thead>
          <tbody>
            ${data.managers.map((m) => `
              <tr>
                <td><strong>${escapeHtml(m.name)}</strong></td>
                <td><span class="pill">${escapeHtml(m.role)}</span></td>
                <td>${m.leads_count}</td>
                <td>${m.open_deals}</td>
                <td><strong>${m.won_deals}</strong></td>
                <td>${m.lost_deals}</td>
                <td><strong>${formatMoney(m.won_revenue_kzt)}</strong></td>
                <td>${m.overdue_tasks > 0 ? `<span class="pill pill-solid">${m.overdue_tasks}</span>` : '0'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}
