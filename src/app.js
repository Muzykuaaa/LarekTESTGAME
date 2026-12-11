import {
  createInitialState, safeLoadState, saveState, getStore, money, number,
  totalCash, inventoryValue, computeMetrics, orderStock, sellItems, withdrawOwnerMoney,
  updateProductPrice, createProduct, setAutomation, runAutomation, runDay, runDays,
  expansionStatus, expandBusiness, resetLearning, setLearningEnabled,
  reconcileCash, reconcileStock, reconcileOwnerCash, getStageLabel, getOperationLabel,
} from './core.js';

let state = safeLoadState();
let page = 'overview';
const filters = { catalogQuery: '', catalogCategory: 'all', operationsQuery: '', operationsType: 'all', operationsStore: 'all', overviewPeriod: 'all' };
const pageNames = { overview: 'Обзор', catalog: 'Ассортимент', operations: 'Операции', automation: 'Автоматизация', growth: 'Развитие' };

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const shortMoney = (value) => {
  const n = Number(value) || 0;
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace('.', ',')} млн ₽`;
  if (Math.abs(n) >= 100_000) return `${Math.round(n / 1000)} тыс. ₽`;
  return money(n);
};
const fmtTime = (iso) => {
  try { return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' }).format(new Date(iso)); }
  catch { return ''; }
};

function persist() {
  const ok = saveState(state);
  if (!ok) toast('Не удалось сохранить', 'Проверьте свободное место в хранилище браузера.', true);
}

function toast(title, detail = '', fail = false) {
  const region = $('#toast-region');
  if (!region) return;
  const node = document.createElement('div');
  node.className = `toast${fail ? ' fail' : ''}`;
  node.innerHTML = `<span>${fail ? '!' : '✓'}</span><div><strong>${esc(title)}</strong><small>${esc(detail)}</small></div>`;
  region.prepend(node);
  window.setTimeout(() => node.remove(), 3900);
}

function activeStore() { return getStore(state); }
function totalRevenueForDay(day = state.day) {
  return state.operations.filter((o) => o.type === 'sale' && o.day === day).reduce((sum, o) => sum + o.revenue, 0);
}
function stageName() {
  return state.stores.length === 1 ? 'Первый ларёк' : state.stores.length === 2 ? 'Районный магазин' : 'Торговая сеть';
}
function updateTopbar() {
  $('#topbar-section').textContent = pageNames[page];
  $('#topbar-day').textContent = `ДЕНЬ ${String(state.day).padStart(2, '0')}`;
  $('#topbar-cash').textContent = money(totalCash(state));
  $('#sidebar-owner-cash').textContent = money(state.ownerCash);
  const select = $('#store-switcher');
  select.innerHTML = state.stores.map((store) => `<option value="${esc(store.id)}" ${store.id === state.activeStoreId ? 'selected' : ''}>${esc(store.name)}</option>`).join('');
  $$('.nav-link').forEach((el) => {
    el.classList.toggle('active', el.dataset.page === page);
    el.title = pageNames[el.dataset.page] || '';
  });
}

function metricCard(label, value, foot, icon, footClass = '') {
  return `<div class="metric-card"><div class="metric-top"><span>${label}</span><span class="metric-icon">${icon}</span></div><div class="metric-value">${value}</div><div class="metric-foot ${footClass}">${foot}</div></div>`;
}

function chartSvg() {
  const days = [];
  for (let d = Math.max(1, state.day - 6); d <= state.day; d += 1) {
    const revenue = state.operations.filter((op) => op.type === 'sale' && op.day === d).reduce((sum, op) => sum + op.revenue, 0);
    days.push({ day: d, revenue });
  }
  const max = Math.max(1000, ...days.map((d) => d.revenue)) * 1.15;
  const x = (i) => 12 + i * (456 / Math.max(1, days.length - 1));
  const y = (v) => 116 - (v / max) * 92;
  const points = days.map((d, i) => [x(i), y(d.revenue)]);
  const line = points.map((p, i) => `${i ? 'L' : 'M'} ${p[0]} ${p[1]}`).join(' ');
  const area = `${line} L ${points[points.length - 1][0]} 124 L ${points[0][0]} 124 Z`;
  const labels = days.map((d, i) => `<text class="chart-axis" x="${x(i)}" y="143" text-anchor="middle">${d.day}</text>`).join('');
  const circles = points.map((p, i) => `<circle class="chart-point" cx="${p[0]}" cy="${p[1]}" r="3.3"><title>День ${days[i].day}: ${money(days[i].revenue)}</title></circle>`).join('');
  return `<svg viewBox="0 0 480 150" role="img" aria-label="Выручка за последние семь игровых дней"><defs><linearGradient id="chartFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#91ad79" stop-opacity=".25"/><stop offset="1" stop-color="#91ad79" stop-opacity="0"/></linearGradient></defs><line class="chart-grid" x1="0" y1="24" x2="480" y2="24"/><line class="chart-grid" x1="0" y1="70" x2="480" y2="70"/><line class="chart-grid" x1="0" y1="116" x2="480" y2="116"/><path class="chart-area" d="${area}"/><path class="chart-line" d="${line}"/>${circles}${labels}</svg>`;
}

function eventIcon(event) {
  if (event.kind === 'warning' || event.kind === 'automation-failed') return ['!', 'warning'];
  if (event.kind?.includes('automation')) return ['⌘', ''];
  if (event.kind === 'learning' || event.kind === 'learning-reset') return ['✳', ''];
  if (event.kind === 'expansion') return ['↗', ''];
  if (event.kind === 'day-close') return ['◷', ''];
  if (event.kind === 'catalog') return ['＋', ''];
  return ['·', ''];
}

function renderActivity(limit = 6) {
  const events = state.events.slice(0, limit);
  if (!events.length) return '<div class="empty-state">Пока тихо. События появятся после первых действий.</div>';
  return `<div class="activity-list">${events.map((event) => {
    const [icon, cls] = eventIcon(event);
    return `<div class="activity-row"><div class="activity-icon ${cls}">${icon}</div><div class="activity-copy"><strong>${esc(event.title)}</strong><span>${esc(event.detail)}</span></div><div class="activity-time">Д${String(event.day).padStart(2, '0')} · ${fmtTime(event.createdAt)}</div></div>`;
  }).join('')}</div>`;
}

function renderStockPreview() {
  const store = activeStore();
  const sorted = [...state.products].sort((a, b) => (store.stocks[a.id] || 0) - (store.stocks[b.id] || 0)).slice(0, 4);
  return `<div class="surface-card"><div class="surface-head"><div><h3>Что на полках</h3><p>${esc(store.name)} · остатки по выбранной точке</p></div><button class="text-link" data-page="catalog">Весь каталог →</button></div><div class="activity-list">${sorted.map((p) => {
    const qty = store.stocks[p.id] || 0;
    const cls = qty === 0 ? 'empty' : qty <= 5 ? 'low' : '';
    const pct = Math.min(100, qty / 28 * 100);
    return `<div class="activity-row"><div class="product-thumb ${p.tint}">${esc(p.emoji)}</div><div class="activity-copy"><strong>${esc(p.name)}</strong><span>${money(p.price)} · себестоимость ${money(p.cost)}</span></div><div style="text-align:right"><strong class="stock-value ${cls}">${number(qty)} ${esc(p.unit)}</strong><div class="stock-track"><span class="${cls}" style="width:${pct}%"></span></div></div></div>`;
  }).join('')}</div></div>`;
}

function renderOverview() {
  const fromDay = filters.overviewPeriod === '7' ? Math.max(1, state.day - 6) : 1;
  const metrics = computeMetrics(state, { fromDay });
  const periodLabel = filters.overviewPeriod === '7' ? 'Последние 7 дней' : 'Всё время';
  const dayRevenue = totalRevenueForDay();
  const profitClass = metrics.profit >= 0 ? 'positive' : 'negative';
  const store = activeStore();
  const todayStats = state.dailyStats.find((entry) => entry.day === state.day);
  const todayCustomers = todayStats?.customers || 0;
  const dayGoal = Math.max(1, state.stores.length * 15);
  const progress = Math.min(100, todayCustomers / dayGoal * 100);
  const learning = state.settings.learning;
  return `
    <div class="page-heading"><div><div class="eyebrow">ВАШЕ ДЕЛО · ${esc(stageName().toUpperCase())}</div><h1>Маленький бизнес. Большие планы.</h1><p>Держите руку на пульсе: касса, полки и покупатели в одном месте.</p></div><div class="heading-actions"><select id="overview-period" class="filter-select" aria-label="Период показателей"><option value="all" ${filters.overviewPeriod === 'all' ? 'selected' : ''}>Всё время</option><option value="7" ${filters.overviewPeriod === '7' ? 'selected' : ''}>Последние 7 дней</option></select><button class="btn btn-light" data-action="withdraw">↗ Забрать себе</button><button class="btn btn-primary" data-action="run-day">Прожить день <span>→</span></button></div></div>
    <div class="metric-grid">
      ${metricCard('Деньги в кассах', shortMoney(metrics.cash), `В ${state.stores.length} ${state.stores.length === 1 ? 'точке' : 'точках'}`, '₽')}
      ${metricCard(`Выручка · ${periodLabel.toLowerCase()}`, shortMoney(metrics.revenue), `Сегодня ${money(dayRevenue)}`, '↗', 'positive')}
      ${metricCard('Расчётная прибыль', shortMoney(metrics.profit), `После себестоимости и расходов · расходы ${shortMoney(metrics.operatingExpenses)}`, '✳', profitClass)}
      ${metricCard('Товар на полках', shortMoney(metrics.inventory), `${number(metrics.unitsSold)} единиц продано`, '▦')}
    </div>
    <div class="hero-grid">
      <section class="hero-card"><div class="hero-copy"><span class="hero-tag">● ${esc(getStageLabel(store.stage))} · ДЕНЬ ${String(state.day).padStart(2, '0')}</span><h2>${esc(store.name)}<br>работает на вас.</h2><p>${state.stores.length === 1 ? 'Первые покупатели уже знают дорогу. Следите за ходовыми товарами, вовремя пополняйте полки и готовьтесь к расширению.' : 'Бизнес растёт: у каждой точки своя касса, склад и история операций. Управляйте сетью без потери контроля.'}</p><div class="hero-bottom"><button class="btn btn-dark" data-page="growth">План развития <span>↗</span></button><span class="hero-note">Следующая цель — новая точка</span></div></div><div class="shop-scene" aria-label="Иллюстрация продуктового магазина"><div class="scene-sun"></div><div class="scene-hill"></div><div class="scene-hill second"></div><div class="shop-building"><div class="shop-roof"></div><div class="shop-sign">СВОЁ ДЕЛО</div><div class="shop-awning"></div><div class="shop-window"><i class="window-box"></i><i class="window-box"></i><i class="window-box"></i></div><div class="shop-door"><i class="door-knob"></i></div></div><div class="scene-person one"></div><div class="scene-person two"></div><div class="scene-crate"></div></div></section>
      <section class="day-panel"><div class="panel-head"><div class="panel-title">Пульс сегодняшнего дня</div><span class="tiny-label">ДЕНЬ ${String(state.day).padStart(2, '0')}</span></div><div class="day-stats"><div class="day-stat"><span>Покупателей</span><strong>${number(todayCustomers)}</strong></div><div class="day-stat"><span>Выручка</span><strong>${shortMoney(dayRevenue)}</strong></div></div><div class="day-progress"><span style="width:${progress}%"></span></div><div class="day-panel-note">${todayCustomers ? `Сегодня пришло ${todayCustomers} покупателей. День можно продолжить или закрыть.` : 'Новый день ещё не начался. Покупатели появятся после запуска симуляции.'}</div><button class="btn btn-primary" data-action="run-day">Запустить следующий день <span>→</span></button><button class="batch-link" data-action="run-week">Симулировать сразу 7 дней ↗</button></section>
    </div>
    <div class="content-grid"><section class="surface-card"><div class="surface-head"><div><h3>Динамика выручки</h3><p>Последние семь игровых дней, ₽</p></div><span class="pill">${state.day > 7 ? '7 дней' : `${state.day} дн.`}</span></div><div class="chart-wrap">${chartSvg()}</div><div class="legend-row"><span><i class="legend-dot"></i>Выручка с продаж</span><span>День симуляции</span></div></section><section class="surface-card"><div class="surface-head"><div><h3>Что происходит</h3><p>Последние события бизнеса</p></div><button class="text-link" data-page="operations">Журнал →</button></div>${renderActivity(5)}</section></div>
    <div style="height:14px"></div><div class="content-grid">${renderStockPreview()}<section class="surface-card"><div class="surface-head"><div><h3>Спрос учится на покупателях</h3><p>Адаптация меняет будущую генерацию покупателей</p></div><span class="pill ${learning.enabled ? '' : 'neutral'}">${learning.enabled ? 'Активна' : 'Пауза'}</span></div><div class="model-table">${state.products.slice(0, 4).map((p) => { const weight = learning.weights[p.id] || 1; return `<div class="model-row"><div class="model-name">${esc(p.name)}</div><div class="model-bar"><span style="width:${Math.max(3, (weight / 1.6) * 100)}%"></span></div><div class="model-value">×${weight.toFixed(2)}</div></div>`; }).join('')}</div><div class="mini-change">Наблюдений: ${learning.sampleDays} игровых дней · коэффициенты хранятся локально</div><div style="margin-top:13px"><button class="btn btn-light btn-small" data-page="automation">Настроить адаптацию ↗</button></div></section></div>
  `;
}

function stockStatus(qty) {
  if (qty === 0) return ['Нет в наличии', 'danger'];
  if (qty <= 5) return ['Мало', 'warning'];
  return ['В наличии', ''];
}

function renderCatalog() {
  const store = activeStore();
  const query = filters.catalogQuery.toLowerCase();
  const categories = [...new Set(state.products.map((p) => p.category))].sort();
  const products = state.products.filter((p) => (filters.catalogCategory === 'all' || p.category === filters.catalogCategory) && `${p.name} ${p.category}`.toLowerCase().includes(query));
  return `<div class="page-heading"><div><div class="eyebrow">ТОВАРЫ И ОСТАТКИ</div><h1>Ассортимент</h1><p>Управляйте ценами, запасом и поставками по каждой точке отдельно.</p></div><div class="heading-actions"><button class="btn btn-light" data-action="order">＋ Поставка</button><button class="btn btn-primary" data-action="add-product">＋ Новый товар</button></div></div>
    <div class="metric-grid">${metricCard('Позиций в каталоге', number(state.products.length), 'Весь ассортимент', '▦')}${metricCard('Остаток на точке', number(state.products.reduce((sum, p) => sum + (store.stocks[p.id] || 0), 0)), esc(store.name), '□')}${metricCard('Стоимость запасов', shortMoney(inventoryValue(state, store.id)), 'По себестоимости', '₽')}${metricCard('Низкий остаток', number(state.products.filter((p) => (store.stocks[p.id] || 0) <= state.settings.automation.threshold).length), 'На уровне порога автозаказа', '⌁', 'negative')}</div>
    <section class="surface-card"><div class="surface-head"><div><h3>Товарная матрица</h3><p>Цены указаны за единицу. Остатки не смешиваются между магазинами.</p></div><span class="pill">${esc(store.name)}</span></div><div class="toolbar"><div class="search-box"><span>⌕</span><input id="catalog-search" type="search" placeholder="Найти товар или категорию" value="${esc(filters.catalogQuery)}"></div><select id="catalog-category" class="filter-select"><option value="all">Все категории</option>${categories.map((c) => `<option value="${esc(c)}" ${filters.catalogCategory === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select><span class="tiny-label">${products.length} ПОЗИЦИЙ</span></div>
      <div class="table-shell"><table class="data-table"><thead><tr><th>ТОВАР</th><th>ОСТАТОК</th><th>СЕБЕСТОИМОСТЬ</th><th>ЦЕНА</th><th>МАРЖА</th><th>СТАТУС</th><th></th></tr></thead><tbody>${products.length ? products.map((p) => {
        const qty = store.stocks[p.id] || 0; const [status, cls] = stockStatus(qty); const pct = Math.max(0, Math.min(100, qty / 30 * 100)); const margin = p.price - p.cost;
        return `<tr><td><div class="product-cell"><div class="product-thumb ${p.tint}">${esc(p.emoji)}</div><div><div class="product-name">${esc(p.name)}</div><div class="product-category">${esc(p.category)} · ${esc(p.unit)}</div></div></div></td><td><div class="stock-value ${qty === 0 ? 'empty' : qty <= 5 ? 'low' : ''}">${number(qty)} ${esc(p.unit)}</div><div class="stock-track"><span class="${qty === 0 ? 'empty' : qty <= 5 ? 'low' : ''}" style="width:${pct}%"></span></div></td><td>${money(p.cost)}</td><td><button class="row-action" data-action="edit-price" data-product="${esc(p.id)}">${money(p.price)} ✎</button></td><td><strong>${money(margin)}</strong><div class="product-category">${Math.round(margin / p.price * 100)}% с цены</div></td><td><span class="pill ${cls}">${status}</span></td><td><div class="row-actions"><button class="row-action primary" data-action="sell" data-product="${esc(p.id)}">Продать</button><button class="row-action" data-action="order" data-product="${esc(p.id)}">＋</button></div></td></tr>`;
      }).join('') : `<tr><td colspan="7"><div class="empty-state"><strong>Ничего не найдено</strong>Измените запрос или выберите другую категорию.</div></td></tr>`}</tbody></table></div>
    </section><div style="height:14px"></div><div class="info-panel"><h3>Как считается запас</h3><p>Поставка добавляет количество и списывает из кассы закупочную стоимость. Продажа уменьшает склад только на фактически выданный товар. Нельзя уйти в отрицательный остаток: недостающая часть чека не проводится.</p></div>`;
}

function opCashText(op) {
  const delta = (op.cashDelta || 0) + (op.peerCashDelta || 0);
  if (op.type === 'cash_transfer' || op.type === 'inventory_transfer' || op.type === 'price_update') return ['Без изменения денег сети', 'amount-neutral'];
  if (delta > 0) return [`+${money(delta)}`, 'amount-positive'];
  if (delta < 0) return [`−${money(Math.abs(delta))}`, 'amount-negative'];
  return [money(0), 'amount-neutral'];
}
function opGoods(op) {
  if (!op.items?.length) return op.note || '—';
  return op.items.map((item) => `${item.productName || item.productId}${item.quantity ? ` ×${item.quantity}` : ''}`).join(', ');
}
function renderOperations() {
  const query = filters.operationsQuery.toLowerCase();
  const rows = state.operations.filter((op) => {
    const store = state.stores.find((s) => s.id === op.storeId);
    const peer = state.stores.find((s) => s.id === op.peerStoreId);
    const text = `${getOperationLabel(op.type)} ${op.note || ''} ${opGoods(op)} ${store?.name || ''} ${peer?.name || ''}`.toLowerCase();
    return (filters.operationsType === 'all' || op.type === filters.operationsType)
      && (filters.operationsStore === 'all' || op.storeId === filters.operationsStore || op.peerStoreId === filters.operationsStore)
      && text.includes(query);
  });
  const allMetrics = computeMetrics(state);
  return `<div class="page-heading"><div><div class="eyebrow">ПОЛНЫЙ КОНТРОЛЬ</div><h1>Журнал операций</h1><p>Каждое движение товара и денег можно проверить по записи.</p></div><div class="heading-actions"><button class="btn btn-light" data-action="audit">Проверить баланс ↗</button><button class="btn btn-primary" data-action="run-week">＋ Создать поток операций</button></div></div>
    <div class="metric-grid">${metricCard('Операций в журнале', number(state.operations.length), 'Записи не перезаписываются', '↗')}${metricCard('Проведено продаж', number(allMetrics.salesCount), `${number(allMetrics.unitsSold)} ед. товара`, '▤')}${metricCard('Закупки', shortMoney(allMetrics.purchases), 'Денежный отток в поставки', '↓', 'negative')}${metricCard('Операционные расходы', shortMoney(allMetrics.operatingExpenses), 'Аренда, команда, коммунальные', '↓', 'negative')}</div>
    <section class="surface-card"><div class="surface-head"><div><h3>Все движения</h3><p>Новые записи находятся сверху. Нажмите «Детали», чтобы увидеть движение кассы и склада.</p></div><span class="pill">${rows.length} записей</span></div><div class="toolbar"><div class="search-box"><span>⌕</span><input id="operations-search" type="search" placeholder="Поиск по товару, операции, магазину" value="${esc(filters.operationsQuery)}"></div><select id="operations-type" class="filter-select"><option value="all">Все типы</option>${['sale','delivery','expense','withdrawal','expansion','cash_transfer','inventory_transfer','liability_payment','price_update'].map((type) => `<option value="${type}" ${filters.operationsType === type ? 'selected' : ''}>${getOperationLabel(type)}</option>`).join('')}</select><select id="operations-store" class="filter-select"><option value="all">Все магазины</option>${state.stores.map((s) => `<option value="${esc(s.id)}" ${filters.operationsStore === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
    <div class="table-shell"><table class="data-table"><thead><tr><th>ДЕНЬ</th><th>ОПЕРАЦИЯ</th><th>МАГАЗИН</th><th>ТОВАРЫ / ДЕТАЛИ</th><th>СУММА ПО КАССЕ</th><th>СТАТУС</th><th></th></tr></thead><tbody>${rows.length ? rows.slice(0, 250).map((op) => {
      const store = state.stores.find((s) => s.id === op.storeId); const [cash, cashClass] = opCashText(op);
      const icon = op.type === 'sale' ? '↗' : op.type === 'delivery' ? '＋' : op.type === 'expense' || op.type === 'expansion' || op.type === 'withdrawal' ? '−' : '↔';
      return `<tr><td><strong>Д${String(op.day).padStart(2,'0')}</strong><div class="product-category">${fmtTime(op.createdAt)}</div></td><td><span class="op-type"><i class="op-sign ${['expense','delivery','expansion','withdrawal'].includes(op.type) ? op.type : ''}">${icon}</i>${getOperationLabel(op.type)}</span></td><td>${esc(store?.name || 'Удалённая точка')}</td><td><div style="max-width:230px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis" title="${esc(opGoods(op))}">${esc(opGoods(op))}</div><div class="product-category">${esc(op.note || '')}</div></td><td class="${cashClass}">${cash}</td><td><span class="pill">Проведено</span></td><td><button class="row-action" data-action="show-op" data-op="${esc(op.id)}">Детали</button></td></tr>`;
    }).join('') : `<tr><td colspan="7"><div class="empty-state"><strong>Записей пока нет</strong>Продайте товар, примите поставку или проживите игровой день.</div></td></tr>`}</tbody></table></div>${rows.length > 250 ? `<div class="muted-copy" style="margin-top:10px">Показаны первые 250 записей из ${rows.length}. Уточните поиск, чтобы найти нужную операцию.</div>` : ''}</section>`;
}

function renderLearningCard() {
  const learning = state.settings.learning;
  const changes = learning.lastChanges || [];
  return `<section class="surface-card"><div class="surface-head"><div><h3>Адаптация спроса</h3><p>Простая модель скользящего среднего по фактическому интересу покупателей</p></div><span class="pill ${learning.enabled ? '' : 'neutral'}">${learning.enabled ? 'Обучается' : 'Пауза'}</span></div><div class="setting-row"><div><strong>Обновлять коэффициенты спроса</strong><small>После каждого игрового дня модель сравнивает запрошенное количество с базовым спросом.</small></div><button class="toggle ${learning.enabled ? 'on' : ''}" data-action="toggle-learning" aria-label="Переключить адаптацию"><span></span></button></div><div class="audit-grid"><div class="audit-cell"><span>Игровых дней с данными</span><strong>${learning.sampleDays}</strong></div><div class="audit-cell"><span>Коэффициент сглаживания</span><strong>0,30</strong></div><div class="audit-cell"><span>Допустимый диапазон</span><strong>0,65–1,60</strong></div></div><div style="height:16px"></div><div class="surface-head"><div><h3>Текущие коэффициенты</h3><p>Чем выше значение, тем чаще товар попадает в будущие корзины.</p></div><button class="btn btn-quiet btn-small" data-action="reset-learning">Сбросить веса</button></div><div class="model-table">${state.products.map((p) => { const weight = learning.weights[p.id] || 1; const change = changes.find((x) => x.productId === p.id); const diff = change ? `${change.delta > 0 ? '+' : ''}${change.delta.toFixed(3)}` : 'без данных'; return `<div><div class="model-row"><div class="model-name">${esc(p.name)}</div><div class="model-bar"><span style="width:${Math.max(3, weight / 1.6 * 100)}%"></span></div><div class="model-value">×${weight.toFixed(2)}</div></div><div class="mini-change">За день запрошено ${change ? `${change.requested} ед. при ориентире ${change.expected}` : '—'} · изменение ${diff}</div></div>`; }).join('')}</div><div class="modal-note" style="margin-top:14px">Формула: новый вес = старый вес × 0,70 + (запрошенное количество / базовый спрос) × 0,30. Результат ограничен диапазоном 0,65–1,60. Коэффициенты влияют на выбор товаров в будущих корзинах, проведённые продажи не меняются.</div></section>`;
}

function renderAutomation() {
  const rule = state.settings.automation;
  const logs = state.events.filter((e) => e.kind?.startsWith('automation')).slice(0, 8);
  return `<div class="page-heading"><div><div class="eyebrow">ПРАВИЛА И ОБУЧЕНИЕ</div><h1>Автоматизация</h1><p>Пусть рутина работает сама. Но каждое действие остаётся видимым и проверяемым.</p></div><div class="heading-actions"><button class="btn btn-light" data-action="check-automation">Проверить сейчас ↻</button></div></div>
    <div class="split-layout"><section class="surface-card"><div class="surface-head"><div><h3>Автопополнение склада</h3><p>Правило проверяется в конце каждого игрового дня.</p></div><span class="pill ${rule.enabled ? '' : 'neutral'}">${rule.enabled ? 'Включено' : 'Выключено'}</span></div><form id="automation-form" class="form-grid"><div class="field full"><label>Состояние правила</label><label style="display:flex;align-items:center;gap:9px;color:#59685a;font-weight:600"><input type="checkbox" name="enabled" ${rule.enabled ? 'checked' : ''}> Включить автоматический заказ</label><span class="field-help">Если выключить правило, настройки сохранятся, но заказы создаваться не будут.</span></div><div class="field"><label for="threshold">Заказывать при остатке</label><input id="threshold" type="number" name="threshold" min="0" max="1000" value="${rule.threshold}" required><span class="field-help">Если доступное количество меньше или равно этому числу.</span></div><div class="field"><label for="target">Доводить запас до</label><input id="target" type="number" name="target" min="1" max="5000" value="${rule.target}" required><span class="field-help">Система закажет разницу до целевого остатка.</span></div><div class="field full"><label for="rule-products">Какие товары проверять</label><select id="rule-products" name="productIds"><option value="all">Весь ассортимент</option></select></div><div class="full"><div class="modal-note">Пример: при остатке 4 и целевом уровне 18 система закажет 14 единиц. Стоимость партии списывается из кассы выбранного магазина. Если денег не хватает, заказ не проводится, остаток не меняется, а отказ появляется в журнале автоматизации.</div></div><div class="full"><button class="btn btn-primary" type="submit">Сохранить правило</button></div></form></section><section class="surface-card"><div class="surface-head"><div><h3>История срабатываний</h3><p>Что система сделала автоматически</p></div><span class="pill">${logs.length} событий</span></div>${logs.length ? `<div class="activity-list">${logs.map((e) => { const [icon, cls] = eventIcon(e); return `<div class="activity-row"><div class="activity-icon ${cls}">${icon}</div><div class="activity-copy"><strong>${esc(e.title)}</strong><span>${esc(e.detail)}</span></div><div class="activity-time">Д${String(e.day).padStart(2,'0')}</div></div>`; }).join('')}</div>` : '<div class="empty-state"><strong>Пока не срабатывало</strong>Включите правило и проживите игровой день. Или нажмите «Проверить сейчас».</div>'}</section></div>
    <div style="height:14px"></div>${renderLearningCard()}`;
}

function renderGrowth() {
  const offer = expansionStatus(state);
  const stage = state.stores.length;
  const metrics = computeMetrics(state);
  const stageLabels = [{ name: 'Ларёк', desc: 'Одна точка, ручные закупки и первые постоянные покупатели.' }, { name: 'Магазин', desc: 'Вторая точка, отдельные остатки и собственная касса.' }, { name: 'Торговая сеть', desc: 'Три точки, больше спроса и необходимость автоматизации.' }];
  const requirements = offer.requirements.map((r) => {
    const pct = Math.min(100, r.target ? r.current / r.target * 100 : r.done ? 100 : 0);
    return `<div class="requirement"><div><span>${esc(r.label)}</span><div class="requirement-bar"><i style="width:${pct}%"></i></div></div><strong>${r.done ? '✓ Готово' : `${number(r.current)} / ${number(r.target)}`}</strong></div>`;
  }).join('');
  return `<div class="page-heading"><div><div class="eyebrow">СТРАТЕГИЯ И РАСШИРЕНИЕ</div><h1>От одной точки к сети</h1><p>Рост требует денег, стабильных продаж и запаса прочности.</p></div><div class="heading-actions"><button class="btn btn-light" data-action="audit">Сверить финансы ↗</button></div></div>
    <section class="growth-hero"><div><span class="hero-tag">ВАШ ТЕКУЩИЙ УРОВЕНЬ</span><h2>${esc(offer.name)}</h2><p>${esc(offer.description)}</p></div><div class="growth-level"><strong>${stage}/3</strong><span>ЭТАПА ОТКРЫТО</span></div></section>
    <div class="stage-track">${stageLabels.map((s, i) => `<div class="stage-card ${stage === i + 1 ? 'active' : stage > i + 1 ? 'done' : ''}"><div class="stage-number">${stage > i + 1 ? '✓' : `0${i + 1}`}</div><h3>${s.name}</h3><p>${s.desc}</p><span class="stage-status">${stage > i + 1 ? 'ЭТАП ПРОЙДЕН' : stage === i + 1 ? 'ТЕКУЩИЙ ЭТАП' : 'ЕЩЁ ВПЕРЕДИ'}</span></div>`).join('')}</div>
    <div class="split-layout"><section class="surface-card"><div class="surface-head"><div><h3>${stage < 3 ? `Следующий шаг: ${esc(offer.next)}` : 'Все точки открыты'}</h3><p>${stage < 3 ? 'Условия открытия новой точки' : 'Теперь управляйте эффективностью сети.'}</p></div><span class="pill ${offer.ready ? '' : 'warning'}">${stage >= 3 ? 'Максимум' : offer.ready ? 'Можно открывать' : 'В процессе'}</span></div>${stage < 3 ? `<div class="requirements">${requirements}</div><div class="info-panel"><h3>Стоимость расширения</h3><p>Запуск точки: <strong>${money(offer.fee)}</strong>. Оборотный капитал: <strong>${money(offer.float)}</strong>. Стартовый товар переводится со склада первой точки, без повторного списания денег.</p></div><div style="margin-top:13px"><button class="btn btn-primary" data-action="expand" ${offer.ready ? '' : 'disabled'}>Открыть новую точку · ${money(offer.fee)} <span>→</span></button></div>` : '<div class="info-panel"><h3>Сеть сформирована</h3><p>Все три точки работают. Теперь следите за кассами, задолженностью, товарными остатками и эффективностью автоматизации.</p></div>'}</section>
      <section class="surface-card"><div class="surface-head"><div><h3>Показатели компании</h3><p>Все магазины вместе</p></div></div><div class="setting-row"><div><strong>Денег в кассах</strong><small>Оборотные средства, включая новые точки</small></div><b>${money(metrics.cash)}</b></div><div class="setting-row"><div><strong>Прибыль по учёту</strong><small>Выручка минус себестоимость и расходы</small></div><b>${money(metrics.profit)}</b></div><div class="setting-row"><div><strong>Операционные расходы</strong><small>Аренда, команда и коммунальные платежи</small></div><b>${money(metrics.operatingExpenses)}</b></div><div class="setting-row"><div><strong>Стоимость запасов</strong><small>По закупочной цене</small></div><b>${money(metrics.inventory)}</b></div><div class="setting-row"><div><strong>Долги по расходам</strong><small>Неоплаченные аренда, команда и коммунальные</small></div><b>${money(state.stores.reduce((sum,s)=>sum+s.liabilities,0))}</b></div><div class="setting-row"><div><strong>Владелец забрал</strong><small>Не уменьшает расчётную прибыль повторно</small></div><b>${money(state.ownerCash)}</b></div></section></div>
    <div style="height:14px"></div><section class="surface-card"><div class="surface-head"><div><h3>Ваши магазины</h3><p>Касса и склад ведутся отдельно по каждой точке.</p></div><span class="pill">${state.stores.length} / 3</span></div><div class="table-shell"><table class="data-table"><thead><tr><th>ТОЧКА</th><th>УРОВЕНЬ</th><th>ДЕНЬ ОТКРЫТИЯ</th><th>ДЕНЬГИ</th><th>ТОВАРНЫЙ ЗАПАС</th><th>ДОЛГИ</th><th></th></tr></thead><tbody>${state.stores.map((s) => `<tr><td><strong>${esc(s.name)}</strong></td><td>${getStageLabel(s.stage)}</td><td>День ${s.openedDay}</td><td><strong>${money(s.cash)}</strong></td><td>${number(state.products.reduce((sum,p)=>sum+(s.stocks[p.id]||0),0))} ед.</td><td>${s.liabilities ? `<span class="pill danger">${money(s.liabilities)}</span>` : '<span class="pill">Нет</span>'}</td><td><button class="row-action" data-action="select-store" data-store="${esc(s.id)}">Управлять</button></td></tr>`).join('')}</tbody></table></div></section>`;
}

function render() {
  updateTopbar();
  const pages = { overview: renderOverview, catalog: renderCatalog, operations: renderOperations, automation: renderAutomation, growth: renderGrowth };
  $('#page-content').innerHTML = (pages[page] || renderOverview)();
  // Product options are populated after page rendering so they always reflect the saved catalogue.
  const ruleProducts = $('#rule-products');
  if (ruleProducts) ruleProducts.innerHTML = `<option value="all">Весь ассортимент</option>${state.products.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}`;
}

function openModal({ title, subtitle, body, submitLabel = 'Провести операцию', form, width = '' }) {
  $('#modal-root').innerHTML = `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}" ${width ? `style="width:${width}"` : ''}><header class="modal-head"><div><h3>${esc(title)}</h3><p>${esc(subtitle)}</p></div><button class="modal-close" type="button" data-action="close-modal" aria-label="Закрыть">×</button></header><form class="modal-form" data-form="${form}">${body}<div class="modal-actions"><button class="btn btn-light" type="button" data-action="close-modal">Отмена</button><button class="btn btn-primary" type="submit">${esc(submitLabel)}</button></div></form></section></div>`;
  const first = $('input,select', $('#modal-root'));
  first?.focus();
}
function productOptions(selected = '') {
  return state.products.map((p) => `<option value="${esc(p.id)}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)} · ${money(p.cost)} закупка</option>`).join('');
}
function storeSelect(selected = state.activeStoreId) {
  return state.stores.map((s) => `<option value="${esc(s.id)}" ${s.id === selected ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
}
function openOrderModal(productId = '') {
  const product = state.products.find((p) => p.id === productId);
  const body = `<div class="field"><label>Магазин</label><select name="storeId">${storeSelect()}</select></div><div class="field"><label>Товар</label><select name="productId">${productOptions(productId)}</select></div><div class="field"><label>Количество</label><input type="number" name="quantity" value="${Math.max(1, (state.settings.automation.target - (activeStore().stocks[productId] || 0)) || 12)}" min="1" max="5000" required><span class="field-help">Стоимость поставки спишется по закупочной цене товара.</span></div><div class="modal-note">Если в выбранной кассе не хватает денег, заказ не проводится. Деньги и остатки останутся без изменений.</div>`;
  openModal({ title: 'Принять поставку', subtitle: 'Поставщик привозит выбранную партию на склад.', body, form: 'order', submitLabel: 'Принять товар' });
}
function openSaleModal(productId = '') {
  const p = state.products.find((x) => x.id === productId);
  const stock = p ? activeStore().stocks[p.id] || 0 : 1;
  const body = `<div class="field"><label>Магазин</label><select name="storeId">${storeSelect()}</select></div><div class="field"><label>Товар</label><select name="productId">${productOptions(productId)}</select></div><div class="field"><label>Количество</label><input type="number" name="quantity" value="1" min="1" max="5000" required><span class="field-help">На выбранной точке сейчас ${number(stock)} ед. товара${p ? ` · выручка за 1 ед. ${money(p.price)}` : ''}.</span></div><div class="modal-note">Продажа не может создать отрицательный остаток. Если товара меньше, чем запрошено, будет проведено только доступное количество.</div>`;
  openModal({ title: 'Новая продажа', subtitle: 'Проведите чек покупателя вручную.', body, form: 'sale', submitLabel: 'Провести продажу' });
}
function openWithdrawModal() {
  const store = activeStore();
  const body = `<div class="field"><label>Из какой кассы вывести</label><select name="storeId">${storeSelect()}</select></div><div class="field"><label>Сумма, ₽</label><input type="number" name="amount" min="1" max="${Math.floor(store.cash)}" value="${Math.max(1, Math.floor(store.cash / 10))}" required><span class="field-help">Деньги перейдут в отдельный кошелёк владельца и перестанут считаться деньгами магазина.</span></div><div class="modal-note">Вывод не уменьшает расчётную прибыль второй раз. Он отражается отдельной операцией и вычитается из кассы.</div>`;
  openModal({ title: 'Забрать деньги себе', subtitle: `Доступно в кассе «${store.name}»: ${money(store.cash)}.`, body, form: 'withdraw', submitLabel: 'Вывести деньги' });
}
function openAddProductModal() {
  const body = `<div class="field"><label>Название товара</label><input name="name" maxlength="60" placeholder="Например, Сок яблочный" required></div><div class="form-grid"><div class="field"><label>Категория</label><input name="category" maxlength="30" placeholder="Напитки" value="Другое"></div><div class="field"><label>Единица</label><input name="unit" maxlength="12" value="шт."></div><div class="field"><label>Себестоимость, ₽</label><input name="cost" type="number" min="1" value="40" required></div><div class="field"><label>Цена продажи, ₽</label><input name="price" type="number" min="2" value="65" required></div></div><div class="modal-note">Новая позиция добавится с нулевым остатком во все магазины. Чтобы появился товар на полке, оформите поставку.</div>`;
  openModal({ title: 'Добавить товар', subtitle: 'Создайте новую позицию в ассортименте.', body, form: 'add-product', submitLabel: 'Добавить в каталог' });
}
function openPriceModal(productId) {
  const p = state.products.find((x) => x.id === productId); if (!p) return;
  const body = `<div class="field"><label>Товар</label><input value="${esc(p.name)}" disabled></div><div class="field"><label>Новая цена продажи, ₽</label><input name="price" type="number" min="1" value="${p.price}" required></div><div class="modal-note">Изменение цены фиксируется отдельной записью. Уже проведённые продажи сохраняют прежнюю цену.</div>`;
  openModal({ title: 'Изменить цену', subtitle: 'Обновление будет действовать для будущих продаж.', body, form: `price:${productId}`, submitLabel: 'Сохранить цену' });
}
function openOperationDetails(operationId) {
  const op = state.operations.find((x) => x.id === operationId); if (!op) return;
  const store = state.stores.find((s) => s.id === op.storeId);
  const peer = state.stores.find((s) => s.id === op.peerStoreId);
  const details = op.items?.length ? `<div class="table-shell"><table class="data-table" style="min-width:0"><thead><tr><th>ТОВАР</th><th>КОЛ-ВО</th><th>ДО</th><th>ПОСЛЕ</th><th>У ПОЛУЧАТЕЛЯ</th><th>СУММА</th></tr></thead><tbody>${op.items.map((item) => `<tr><td>${esc(item.productName || item.productId)}</td><td>${item.quantity}</td><td>${item.stockBefore ?? '—'}</td><td>${item.stockAfter ?? '—'}</td><td>${item.peerStockBefore != null ? `${item.peerStockBefore} → ${item.peerStockAfter}` : '—'}</td><td>${money(item.totalRevenue || item.totalCost || 0)}</td></tr>`).join('')}</tbody></table></div>` : `<div class="modal-note">${esc(op.note || 'Операция без товарных строк.')}</div>`;
  const cashLine = op.cashBefore == null ? 'Изменение кассы не применялось.' : `Касса «${esc(store?.name || '')}»: ${money(op.cashBefore)} → ${money(op.cashAfter)} (${op.cashDelta > 0 ? '+' : ''}${money(op.cashDelta)}).`;
  const peerLine = peer ? `<p class="muted-copy">Встречная точка «${esc(peer.name)}»: ${money(op.peerCashBefore ?? 0)} → ${money(op.peerCashAfter ?? 0)} (${op.peerCashDelta > 0 ? '+' : ''}${money(op.peerCashDelta)}).</p>` : '';
  openModal({ title: getOperationLabel(op.type), subtitle: `День ${op.day} · ${esc(store?.name || 'Магазин')}`, body: `<div class="info-panel"><h3>${esc(op.note || getOperationLabel(op.type))}</h3><p>${cashLine}</p>${peerLine}<p>Сумма операции: <strong>${money(op.amount)}</strong>${op.unpaidAmount ? ` · не оплачено: <strong>${money(op.unpaidAmount)}</strong>` : ''}${op.cogs ? ` · себестоимость проданного: <strong>${money(op.cogs)}</strong>` : ''}</p></div>${details}<div class="modal-note">ID записи: ${esc(op.id)}. Операция проведена и не редактируется. Последующие действия оформляются отдельными записями.</div>`, form: 'details', submitLabel: 'Закрыть' });
  const submit = $('form[data-form="details"]', $('#modal-root'));
  submit?.addEventListener('submit', (e) => { e.preventDefault(); closeModal(); });
}
function closeModal() { $('#modal-root').innerHTML = ''; }

function handleAction(action, target) {
  switch (action) {
    case 'run-day': {
      const result = runDay(state); persist(); render(); toast(`День ${result.day} завершён`, `${result.customers} покупателей · ${result.soldUnits} ед. продано · выручка ${money(result.revenue)}.`); break;
    }
    case 'run-week': {
      const results = runDays(state, 7); persist(); render();
      const revenue = results.reduce((sum, r) => sum + r.revenue, 0); const units = results.reduce((sum, r) => sum + r.soldUnits, 0);
      toast('Симуляция завершена', `7 дней · ${number(results.reduce((sum,r)=>sum+r.customers,0))} покупателей · ${units} ед. · ${money(revenue)} выручки.`); break;
    }
    case 'order': openOrderModal(target?.dataset.product || ''); break;
    case 'sell': openSaleModal(target?.dataset.product || ''); break;
    case 'withdraw': openWithdrawModal(); break;
    case 'add-product': openAddProductModal(); break;
    case 'edit-price': openPriceModal(target.dataset.product); break;
    case 'close-modal': closeModal(); break;
    case 'backdrop-close': if (target.classList.contains('modal-backdrop')) closeModal(); break;
    case 'show-op': openOperationDetails(target.dataset.op); break;
    case 'audit': showAudit(); break;
    case 'expand': {
      const result = expandBusiness(state);
      if (!result.ok) toast('Расширение пока недоступно', result.reason, true);
      else { page = 'growth'; persist(); render(); toast('Новая точка открыта', `${result.store.name}: стартовый бюджет ${money(result.float)}, перемещено позиций ${result.transferredItems}.`); }
      break;
    }
    case 'select-store': state.activeStoreId = target.dataset.store; persist(); render(); toast('Точка выбрана', `Теперь управляете магазином «${activeStore().name}».`); break;
    case 'check-automation': {
      const result = runAutomation(state); persist(); render();
      toast('Проверка завершена', result.skipped ? 'Правило выключено или магазин не найден.' : `Проверено позиций: ${result.checked}. Создано поставок: ${result.ordered}.`); break;
    }
    case 'toggle-learning': setLearningEnabled(state, !state.settings.learning.enabled); persist(); render(); toast('Настройки адаптации обновлены', state.settings.learning.enabled ? 'Новые наблюдения будут менять будущий спрос.' : 'Текущие коэффициенты сохранены.'); break;
    case 'reset-learning': {
      if (!window.confirm('Сбросить только коэффициенты адаптации? История продаж, товары и деньги останутся без изменений.')) return;
      resetLearning(state); persist(); render(); toast('Коэффициенты сброшены', 'Все веса вернулись к 1.00. История не затронута.'); break;
    }
    default: break;
  }
}

function showAudit() {
  const cash = reconcileCash(state);
  const stock = reconcileStock(state);
  const owner = reconcileOwnerCash(state);
  const m = computeMetrics(state);
  const body = `<div class="audit-status ${cash.ok && stock.ok ? '' : 'fail'}">${cash.ok && stock.ok && owner.ok ? '✓' : '!'} ${cash.ok && stock.ok && owner.ok ? 'Сверка пройдена: остатки, касса и кошелёк владельца сходятся' : 'Обнаружено расхождение'}</div><div class="audit-grid"><div class="audit-cell"><span>Начальный капитал</span><strong>${money(cash.opening)}</strong></div><div class="audit-cell"><span>Сумма изменений</span><strong>${money(cash.deltas)}</strong></div><div class="audit-cell"><span>По журналу должно быть</span><strong>${money(cash.expected)}</strong></div><div class="audit-cell"><span>Фактическая касса</span><strong>${money(cash.actual)}</strong></div><div class="audit-cell"><span>Разница кассы</span><strong>${money(cash.difference)}</strong></div><div class="audit-cell"><span>Незаполненных складских сверок</span><strong>${stock.issues.length}</strong></div><div class="audit-cell"><span>Кошелёк владельца</span><strong>${money(owner.actual)}</strong></div></div><div class="audit-ledger">Формула кассы: стартовые деньги всех точек + денежные изменения операций. Между магазинами переводы взаимно компенсируются. Вывод владельцу остаётся отдельным от кошелька магазина. Кошелёк по журналу: ${money(owner.expected)} (фактически ${money(owner.actual)}). ${stock.ok ? 'Склад: начальный остаток + движения по товарным строкам совпадает с текущим остатком.' : `Расхождения: ${esc(JSON.stringify(stock.issues))}`}<br>Прибыль: ${money(m.revenue)} выручки − ${money(m.cogs)} себестоимости проданных товаров − ${money(m.operatingExpenses)} ежедневных расходов = ${money(m.profit)}. Закупки и открытие новых точек влияют на деньги и запасы, но не вычитаются повторно из расчётной прибыли.</div>`;
  openModal({ title: 'Сверка учёта', subtitle: 'Проверка кассы и товарных остатков по журналу операций.', body, form: 'audit-details', submitLabel: 'Готово' });
  $('form[data-form="audit-details"]', $('#modal-root'))?.addEventListener('submit', (e) => { e.preventDefault(); closeModal(); });
}

$('#page-content').addEventListener('click', (event) => {
  const pageButton = event.target.closest('[data-page]');
  if (pageButton && pageButton.dataset.page) {
    page = pageButton.dataset.page;
    render();
    return;
  }
  const actionButton = event.target.closest('[data-action]');
  if (actionButton) handleAction(actionButton.dataset.action, actionButton);
});
$('#sidebar').addEventListener('click', (event) => {
  const nav = event.target.closest('[data-page]');
  if (nav) { page = nav.dataset.page; render(); }
  const action = event.target.closest('[data-action]');
  if (action) handleAction(action.dataset.action, action);
});
$('#modal-root').addEventListener('click', (event) => {
  if (event.target.classList.contains('modal-backdrop')) { closeModal(); return; }
  const action = event.target.closest('[data-action]');
  if (action && action.dataset.action !== 'backdrop-close') handleAction(action.dataset.action, action);
});
$('#store-switcher').addEventListener('change', (event) => { state.activeStoreId = event.target.value; persist(); render(); });
$('#page-content').addEventListener('change', (event) => {
  if (event.target.id === 'catalog-category') { filters.catalogCategory = event.target.value; render(); }
  if (event.target.id === 'overview-period') { filters.overviewPeriod = event.target.value; render(); }
  if (event.target.id === 'operations-type') { filters.operationsType = event.target.value; render(); }
  if (event.target.id === 'operations-store') { filters.operationsStore = event.target.value; render(); }
});
$('#page-content').addEventListener('input', (event) => {
  if (event.target.id === 'catalog-search') { filters.catalogQuery = event.target.value; const pos = event.target.selectionStart; render(); const field = $('#catalog-search'); field?.focus(); field?.setSelectionRange(pos, pos); }
  if (event.target.id === 'operations-search') { filters.operationsQuery = event.target.value; const pos = event.target.selectionStart; render(); const field = $('#operations-search'); field?.focus(); field?.setSelectionRange(pos, pos); }
});

$('#modal-root').addEventListener('submit', (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const data = new FormData(form);
  const type = form.dataset.form;
  let result;
  if (type === 'order') {
    result = orderStock(state, { storeId: data.get('storeId'), productId: data.get('productId'), quantity: data.get('quantity') });
    if (!result.ok) { toast(result.reason === 'not_enough_money' ? 'Не хватает денег на поставку' : 'Не удалось принять поставку', result.reason === 'not_enough_money' ? `Нужно ${money(result.needed)}, доступно ${money(result.available)}. Не хватает ${money(result.shortage)}. Операция не проведена.` : result.reason, true); return; }
    toast('Поставка принята', `Запас увеличен на ${result.quantity}, из кассы списано ${money(result.amount)}.`);
  } else if (type === 'sale') {
    result = sellItems(state, { storeId: data.get('storeId'), requestedItems: [{ productId: data.get('productId'), quantity: data.get('quantity') }] });
    if (!result.ok) { toast('Продажа не проведена', 'На складе нет выбранного товара. Остаток не изменился.', true); return; }
    toast('Продажа проведена', `${result.soldUnits} ед. · выручка ${money(result.revenue)}.${result.lostUnits ? ` Не хватило ${result.lostUnits} ед., они не списаны.` : ''}`);
  } else if (type === 'withdraw') {
    result = withdrawOwnerMoney(state, { storeId: data.get('storeId'), amount: data.get('amount') });
    if (!result.ok) { toast('Не удалось вывести деньги', result.reason === 'not_enough_money' ? `Доступно ${money(result.available)}, запрошено ${money(result.needed)}.` : result.reason, true); return; }
    toast('Деньги переведены владельцу', `${money(result.amount)} добавлено в отдельный кошелёк.`);
  } else if (type === 'add-product') {
    result = createProduct(state, { name: data.get('name'), category: data.get('category'), unit: data.get('unit'), cost: data.get('cost'), price: data.get('price') });
    if (!result.ok) { toast('Не удалось добавить товар', result.reason, true); return; }
    toast('Товар добавлен', `${result.product.name} появился в каталоге с нулевым остатком.`);
  } else if (type.startsWith('price:')) {
    result = updateProductPrice(state, { productId: type.slice(6), price: data.get('price') });
    if (!result.ok) { toast('Цена не изменена', result.reason, true); return; }
    toast('Цена обновлена', `${money(result.before)} → ${money(result.after)}. Старые продажи не изменились.`);
  } else if (type === 'automation') {
    result = setAutomation(state, { enabled: data.has('enabled'), threshold: data.get('threshold'), target: data.get('target'), productIds: 'all' });
    if (!result.ok) { toast('Правило не сохранено', result.reason, true); return; }
    toast('Правило сохранено', state.settings.automation.enabled ? `Порог ${state.settings.automation.threshold}, целевой остаток ${state.settings.automation.target}.` : 'Автозаказ выключен.');
  }
  closeModal();
  persist();
  render();
});

// Automation form lives in the page, not in the modal root.
$('#page-content').addEventListener('submit', (event) => {
  const form = event.target.closest('#automation-form');
  if (!form) return;
  event.preventDefault();
  const data = new FormData(form);
  const result = setAutomation(state, { enabled: data.has('enabled'), threshold: data.get('threshold'), target: data.get('target'), productIds: data.get('productIds') || 'all' });
  if (!result.ok) { toast('Правило не сохранено', result.reason, true); return; }
  persist(); render(); toast('Правило сохранено', state.settings.automation.enabled ? `Порог ${state.settings.automation.threshold}, целевой запас ${state.settings.automation.target}.` : 'Автозаказ выключен.');
});

render();
