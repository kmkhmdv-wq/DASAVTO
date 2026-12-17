import { api, escapeHtml, formatMoney, formatDateTime } from '../api.js';
import { icon } from '../icons.js';

export const PIPELINE_STAGES = [
  { key: 'new_lead', label: 'Новая заявка' },
  { key: 'qualification', label: 'Выявление потребности' },
  { key: 'viewing', label: 'Показ авто (Акмешит 15а)' },
  { key: 'credit_application', label: 'Заявка на автокредит' },
  { key: 'closing', label: 'Оформление и выдача' },
  { key: 'won', label: 'Успешная сделка' },
  { key: 'lost', label: 'Неуспешная' }
];

const STAGE_LABEL_MAP = Object.fromEntries(PIPELINE_STAGES.map((s) => [s.key, s.label]));

export async function renderDeals(container, ctx) {
  const filters = ctx.state.dealFilters || { stage: 'all', outcome: 'all', q: '' };
  const qs = new URLSearchParams(filters).toString();
  const { deals } = await api(`/api/deals?${qs}`);

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">Продажа новых и б/у авто • Кредитование</div>
        <h1 class="page-title">Сделки</h1>
      </div>
      <div style="display: flex; gap: 8px;">
        <button class="btn btn-secondary" id="go-funnel-btn">${icon('funnel', 15)} Воронка продаж</button>
        <button class="btn btn-primary" id="btn-add-deal">${icon('plus', 15)} Новая сделка</button>
      </div>
    </div>

    <div class="toolbar">
      <input id="deal-search" class="input" placeholder="Поиск по авто, клиенту..." value="${escapeHtml(filters.q)}">
      <select id="deal-stage" class="select">
        <option value="all" ${filters.stage === 'all' ? 'selected' : ''}>Все этапы</option>
        ${PIPELINE_STAGES.map((s) => `<option value="${s.key}" ${filters.stage === s.key ? 'selected' : ''}>${s.label}</option>`).join('')}
      </select>
      <select id="deal-outcome" class="select">
        <option value="all" ${filters.outcome === 'all' ? 'selected' : ''}>Все исходы</option>
        <option value="open" ${filters.outcome === 'open' ? 'selected' : ''}>В работе</option>
        <option value="won" ${filters.outcome === 'won' ? 'selected' : ''}>Успешные</option>
        <option value="lost" ${filters.outcome === 'lost' ? 'selected' : ''}>Неуспешные</option>
      </select>
    </div>

    <div class="table-wrap">
      <table class="crm-table">
        <thead>
          <tr>
            <th>Сделка / Автомобиль</th>
            <th>Клиент</th>
            <th>Стоимость и ПВ</th>
            <th>Этап воронки</th>
            <th>Менеджер</th>
            <th>Управление</th>
          </tr>
        </thead>
        <tbody>
          ${deals.length === 0 ? '<tr><td colspan="6" style="color: var(--text-muted);">Сделок не найдено</td></tr>' : deals.map((d) => `
            <tr>
              <td>
                <div style="font-weight: 700;">${escapeHtml(d.car_brand)} ${escapeHtml(d.car_model)} ${d.car_year || ''}</div>
                <div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(d.body_type)} • ${escapeHtml(d.car_condition)}</div>
              </td>
              <td>
                <button class="link-btn" data-open-client="${d.client_id}">${escapeHtml(d.client_name)}</button>
                <div style="font-size: 12px; color: var(--text-muted);">${escapeHtml(d.client_phone || '—')}</div>
              </td>
              <td>
                <div style="font-weight: 700;">${formatMoney(d.price_kzt)}</div>
                <div style="font-size: 12px; color: var(--text-secondary);">
                  ${d.no_down_payment ? 'Без ПВ' : 'ПВ: ' + formatMoney(d.down_payment_kzt)} • ${escapeHtml(d.credit_history_type)}
                </div>
              </td>
              <td>
                <span class="pill ${d.outcome === 'won' ? 'pill-solid' : d.outcome === 'lost' ? 'pill-muted' : ''}">
                  ${escapeHtml(STAGE_LABEL_MAP[d.stage] || d.stage)}
                </span>
                ${d.loss_reason ? `<div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">Причина: ${escapeHtml(d.loss_reason)}</div>` : ''}
              </td>
              <td>
                <div>${escapeHtml(d.manager_name || '—')}</div>
                <div style="font-size: 11px; color: var(--text-muted);">${formatDateTime(d.updated_at)}</div>
              </td>
              <td>
                <div style="display: flex; gap: 6px; flex-wrap: wrap;">
                  <select class="select" style="padding: 5px 8px; font-size: 12px; width: auto;" data-deal-stage-select="${d.id}">
                    ${PIPELINE_STAGES.map((s) => `<option value="${s.key}" ${d.stage === s.key ? 'selected' : ''}>${s.label}</option>`).join('')}
                  </select>
                </div>
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;

  const applyFilter = () => {
    ctx.state.dealFilters = {
      q: container.querySelector('#deal-search').value,
      stage: container.querySelector('#deal-stage').value,
      outcome: container.querySelector('#deal-outcome').value
    };
    ctx.refresh();
  };
  let t;
  container.querySelector('#deal-search').addEventListener('input', () => {
    clearTimeout(t);
    t = setTimeout(applyFilter, 260);
  });
  container.querySelector('#deal-stage').addEventListener('change', applyFilter);
  container.querySelector('#deal-outcome').addEventListener('change', applyFilter);
  container.querySelector('#go-funnel-btn').addEventListener('click', () => ctx.navigate('funnel'));
  container.querySelector('#btn-add-deal').addEventListener('click', () => ctx.openNewDealModal());

  container.querySelectorAll('[data-open-client]').forEach((b) => {
    b.addEventListener('click', () => ctx.openClientDrawer(Number(b.dataset.openClient)));
  });

  container.querySelectorAll('[data-deal-stage-select]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const dealId = Number(sel.dataset.dealStageSelect);
      const nextStage = sel.value;
      if (nextStage === 'lost') {
        openLossReasonModal(dealId, ctx);
        return;
      }
      await api(`/api/deals/${dealId}`, { method: 'PATCH', body: { stage: nextStage } });
      ctx.toast('Этап сделки обновлён');
      ctx.refresh();
    });
  });
}

export async function renderFunnel(container, ctx) {
  const { deals } = await api('/api/deals');
  const kanbanStages = PIPELINE_STAGES;

  container.innerHTML = `
    <div class="section-header">
      <div>
        <div class="eyebrow">Перетаскивайте карточки или используйте быстрое переключение этапа</div>
        <h1 class="page-title">Воронка продаж</h1>
      </div>
      <div style="display: flex; gap: 8px;">
        <button class="btn btn-secondary" id="go-deals-list">Список сделок</button>
        <button class="btn btn-primary" id="funnel-add-deal">${icon('plus', 15)} Новая сделка</button>
      </div>
    </div>

    <div class="kanban-board">
      ${kanbanStages.map((st) => {
        const colDeals = deals.filter((d) => d.stage === st.key);
        const sum = colDeals.reduce((acc, d) => acc + Number(d.price_kzt || 0), 0);
        return `
          <div class="kanban-col" data-stage-col="${st.key}">
            <div class="kanban-col-head">
              <div style="display: flex; justify-content: space-between; align-items: center;">
                <strong style="font-size: 13px;">${escapeHtml(st.label)}</strong>
                <span class="pill ${st.key === 'won' ? 'pill-solid' : ''}">${colDeals.length}</span>
              </div>
              <div style="font-size: 12px; color: var(--text-muted); margin-top: 4px;">${formatMoney(sum)}</div>
            </div>
            <div class="kanban-cards">
              ${colDeals.map((d) => `
                <div class="deal-card" draggable="true" data-deal-id="${d.id}">
                  <div style="display: flex; justify-content: space-between; gap: 6px; margin-bottom: 6px;">
                    <span class="pill">${escapeHtml(d.car_condition)}</span>
                    <span class="pill ${d.no_down_payment ? 'pill-dashed' : ''}">${d.no_down_payment ? 'Без ПВ' : 'С ПВ'}</span>
                  </div>
                  <div style="font-weight: 700; font-size: 14px; margin-bottom: 4px;">
                    ${escapeHtml(d.car_brand)} ${escapeHtml(d.car_model)} ${d.car_year || ''}
                  </div>
                  <div style="font-weight: 800; font-size: 15px; margin-bottom: 6px;">${formatMoney(d.price_kzt)}</div>
                  <div>
                    <button class="link-btn" style="font-size: 12px;" data-open-client="${d.client_id}">${escapeHtml(d.client_name)}</button>
                  </div>
                  <div style="font-size: 11px; color: var(--text-muted); margin-top: 4px;">Менеджер: ${escapeHtml(d.manager_name || '—')}</div>
                  ${d.loss_reason ? `<div style="font-size: 11px; color: var(--text-secondary); margin-top: 4px;">Причина: ${escapeHtml(d.loss_reason)}</div>` : ''}
                  <div style="margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--border-subtle);">
                    <select class="select" style="padding: 4px 6px; font-size: 11px;" data-move-deal="${d.id}">
                      ${kanbanStages.map((opt) => `<option value="${opt.key}" ${d.stage === opt.key ? 'selected' : ''}>${opt.label}</option>`).join('')}
                    </select>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  container.querySelector('#go-deals-list').addEventListener('click', () => ctx.navigate('deals'));
  container.querySelector('#funnel-add-deal').addEventListener('click', () => ctx.openNewDealModal());

  container.querySelectorAll('[data-open-client]').forEach((b) => {
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      ctx.openClientDrawer(Number(b.dataset.openClient));
    });
  });

  container.querySelectorAll('[data-move-deal]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const dealId = Number(sel.dataset.moveDeal);
      const nextStage = sel.value;
      if (nextStage === 'lost') {
        openLossReasonModal(dealId, ctx);
        return;
      }
      await api(`/api/deals/${dealId}`, { method: 'PATCH', body: { stage: nextStage } });
      ctx.toast('Сделка перемещена по воронке');
      ctx.refresh();
    });
  });

  // Drag & drop support
  let draggedDealId = null;
  container.querySelectorAll('.deal-card').forEach((card) => {
    card.addEventListener('dragstart', () => {
      draggedDealId = Number(card.dataset.dealId);
    });
  });

  container.querySelectorAll('.kanban-col').forEach((col) => {
    col.addEventListener('dragover', (e) => {
      e.preventDefault();
      col.classList.add('drag-over');
    });
    col.addEventListener('dragleave', () => col.classList.remove('drag-over'));
    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('drag-over');
      if (!draggedDealId) return;
      const targetStage = col.dataset.stageCol;
      if (targetStage === 'lost') {
        openLossReasonModal(draggedDealId, ctx);
        return;
      }
      await api(`/api/deals/${draggedDealId}`, { method: 'PATCH', body: { stage: targetStage } });
      ctx.toast('Этап обновлён');
      ctx.refresh();
    });
  });
}

function openLossReasonModal(dealId, ctx) {
  ctx.openModal('Закрыть сделку как неуспешную', `
    <form id="loss-reason-form">
      <div class="field">
        <label>Причина отказа / срыва сделки</label>
        <select name="preset" class="select" id="loss-preset">
          <option value="Отказ банка в автокредитовании">Отказ банка в автокредитовании</option>
          <option value="Не устроил ежемесячный платёж">Не устроил ежемесячный платёж</option>
          <option value="Клиент перестал выходить на связь">Клиент перестал выходить на связь</option>
          <option value="Купил автомобиль в другом месте">Купил автомобиль в другом месте</option>
          <option value="custom">Другая причина (указать вручную)</option>
        </select>
      </div>
      <div class="field">
        <label>Комментарий</label>
        <input name="custom_reason" class="input" placeholder="Уточните детали при необходимости">
      </div>
      <div style="display: flex; justify-content: flex-end; gap: 10px;">
        <button type="button" class="btn btn-ghost" id="cancel-loss">Отмена</button>
        <button type="submit" class="btn btn-primary">Закрыть как неуспешную</button>
      </div>
    </form>
  `, (modalEl) => {
    modalEl.querySelector('#cancel-loss').addEventListener('click', () => {
      ctx.closeModal();
      ctx.refresh();
    });
    modalEl.querySelector('#loss-reason-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const preset = fd.get('preset');
      const custom = String(fd.get('custom_reason') || '').trim();
      const lossReason = preset === 'custom' ? (custom || 'Другая причина') : (custom ? `${preset}: ${custom}` : preset);
      await api(`/api/deals/${dealId}`, { method: 'PATCH', body: { stage: 'lost', loss_reason: lossReason } });
      ctx.closeModal();
      ctx.toast('Сделка закрыта как неуспешная');
      ctx.refresh();
    });
  });
}
