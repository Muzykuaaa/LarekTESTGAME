export const SAVE_KEY = 'lavka-manager-save-v1';
export const MODEL_LIMITS = Object.freeze({ min: 0.65, max: 1.6, alpha: 0.3 });

export const money = (value) => new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'RUB', maximumFractionDigits: 0,
}).format(Number(value) || 0);

export const number = (value) => new Intl.NumberFormat('ru-RU').format(Number(value) || 0);

export function makeId(prefix = 'id') {
  const uuid = globalThis.crypto?.randomUUID?.();
  return `${prefix}_${uuid || `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`}`;
}

const seedProducts = [
  { id: 'bread', name: 'Хлеб «Домашний»', category: 'Выпечка', unit: 'шт.', cost: 28, price: 49, baseDailyDemand: 7, emoji: '🍞', tint: 'sand', initialStock: 26 },
  { id: 'milk', name: 'Молоко 3,2%', category: 'Молочное', unit: 'бут.', cost: 42, price: 69, baseDailyDemand: 6, emoji: '🥛', tint: 'blue', initialStock: 22 },
  { id: 'coffee', name: 'Кофе в зёрнах', category: 'Напитки', unit: 'пач.', cost: 110, price: 169, baseDailyDemand: 4, emoji: '☕', tint: 'coffee', initialStock: 16 },
  { id: 'apples', name: 'Яблоки сезонные', category: 'Овощи и фрукты', unit: 'кг', cost: 22, price: 39, baseDailyDemand: 7, emoji: '🍎', tint: 'rose', initialStock: 28 },
  { id: 'eggs', name: 'Яйца С1', category: 'Молочное', unit: 'уп.', cost: 75, price: 109, baseDailyDemand: 4, emoji: '🥚', tint: 'cream', initialStock: 18 },
  { id: 'cheese', name: 'Сыр фермерский', category: 'Молочное', unit: 'уп.', cost: 120, price: 179, baseDailyDemand: 3, emoji: '🧀', tint: 'gold', initialStock: 14 },
];

function emptyStock(products) {
  return Object.fromEntries(products.map((p) => [p.id, 0]));
}

export function createInitialState() {
  const products = seedProducts.map(({ initialStock, ...p }) => ({ ...p }));
  const openingStock = Object.fromEntries(seedProducts.map((p) => [p.id, p.initialStock]));
  const store = {
    id: 'store_1', name: 'Ларёк на районе', stage: 'kiosk', openedDay: 1,
    cash: 30000, initialCash: 30000,
    stocks: { ...openingStock }, openingStock,
    liabilities: 0,
  };
  return {
    version: 1,
    createdAt: new Date().toISOString(),
    day: 1,
    activeStoreId: store.id,
    ownerCash: 0,
    initialOwnerCash: 0,
    products,
    stores: [store],
    operations: [],
    events: [{ id: makeId('event'), day: 1, kind: 'system', title: 'Дело открыто', detail: 'Первый ларёк уже работает. Пора знакомиться с поставщиками и покупателями.', createdAt: new Date().toISOString() }],
    settings: {
      automation: { enabled: false, threshold: 5, target: 18, productIds: 'all' },
      learning: { enabled: true, weights: Object.fromEntries(products.map((p) => [p.id, 1])), sampleDays: 0, lastChanges: [], lastUpdatedDay: null },
    },
    counters: { customers: 0, soldUnits: 0, lostUnits: 0 },
    dailyStats: [],
  };
}

export function safeLoadState(storage = globalThis.localStorage) {
  if (!storage) return createInitialState();
  try {
    const raw = storage.getItem(SAVE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.stores) || !Array.isArray(parsed.products)) return createInitialState();
    return hydrateState(parsed);
  } catch {
    return createInitialState();
  }
}

export function hydrateState(state) {
  const fresh = createInitialState();
  const next = { ...fresh, ...state };
  next.settings = {
    ...fresh.settings,
    ...(state.settings || {}),
    automation: { ...fresh.settings.automation, ...(state.settings?.automation || {}) },
    learning: { ...fresh.settings.learning, ...(state.settings?.learning || {}) },
  };
  next.settings.learning.weights = { ...fresh.settings.learning.weights, ...(state.settings?.learning?.weights || {}) };
  next.products = state.products.map((p) => ({ ...p, emoji: p.emoji || '📦', tint: p.tint || 'sand', baseDailyDemand: p.baseDailyDemand || 3 }));
  next.stores = state.stores.map((s) => ({
    ...s,
    stocks: { ...emptyStock(next.products), ...(s.stocks || {}) },
    openingStock: { ...emptyStock(next.products), ...(s.openingStock || {}) },
    liabilities: Number(s.liabilities || 0),
  }));
  next.operations = Array.isArray(state.operations) ? state.operations : [];
  next.events = Array.isArray(state.events) ? state.events : [];
  next.counters = { customers: 0, soldUnits: 0, lostUnits: 0, ...(state.counters || {}) };
  next.dailyStats = Array.isArray(state.dailyStats) ? state.dailyStats : [];
  if (!next.stores.some((s) => s.id === next.activeStoreId)) next.activeStoreId = next.stores[0]?.id;
  return next;
}

export function saveState(state, storage = globalThis.localStorage) {
  if (!storage) return false;
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

export function getStore(state, storeId = state.activeStoreId) {
  return state.stores.find((store) => store.id === storeId) || null;
}

export function totalCash(state) {
  return state.stores.reduce((sum, store) => sum + store.cash, 0);
}

export function inventoryValue(state, storeId = null) {
  const stores = storeId ? state.stores.filter((s) => s.id === storeId) : state.stores;
  return stores.reduce((sum, store) => sum + state.products.reduce((row, p) => row + (store.stocks[p.id] || 0) * p.cost, 0), 0);
}

function addEvent(state, kind, title, detail, extra = {}) {
  const event = { id: makeId('event'), day: state.day, kind, title, detail, createdAt: new Date().toISOString(), ...extra };
  state.events.unshift(event);
  if (state.events.length > 500) state.events.length = 500;
  return event;
}

function addOperation(state, operation) {
  const full = {
    id: makeId('op'), day: state.day, createdAt: new Date().toISOString(),
    status: 'posted', cashDelta: 0, peerCashDelta: 0, amount: 0, cashBefore: null, cashAfter: null, peerCashBefore: null, peerCashAfter: null, items: [], ...operation,
  };
  state.operations.unshift(full);
  return full;
}

export function orderStock(state, { storeId = state.activeStoreId, productId, quantity, source = 'manual' }) {
  const store = getStore(state, storeId);
  const product = state.products.find((p) => p.id === productId);
  const qty = Math.floor(Number(quantity));
  if (!store || !product || !Number.isFinite(qty) || qty <= 0) return { ok: false, reason: 'Проверьте товар и количество.' };
  const amount = qty * product.cost;
  if (store.cash < amount) {
    const result = { ok: false, reason: 'not_enough_money', needed: amount, available: store.cash, shortage: amount - store.cash };
    if (source === 'automation') addEvent(state, 'automation-failed', 'Автозаказ не прошёл', `${product.name}: нужно ${money(amount)}, в кассе ${money(store.cash)}. Остаток не менялся.`, { storeId, productId });
    return result;
  }
  const before = store.stocks[productId] || 0;
  const cashBefore = store.cash;
  store.cash -= amount;
  store.stocks[productId] = before + qty;
  addOperation(state, {
    type: 'delivery', storeId, source, amount, cashDelta: -amount, cashBefore, cashAfter: store.cash,
    note: source === 'automation' ? 'Заказ по правилу автопополнения' : 'Поставка от поставщика',
    items: [{ productId, productName: product.name, quantity: qty, unitCost: product.cost, unitPrice: product.price, totalCost: amount, totalRevenue: 0, storeStockDelta: qty, peerStockDelta: 0, stockBefore: before, stockAfter: before + qty }],
  });
  if (source === 'automation') addEvent(state, 'automation-success', 'Автопополнение сработало', `${product.name}: поставка ${qty} ${product.unit} на ${money(amount)}. Остаток вырос с ${before} до ${before + qty}.`, { storeId, productId });
  return { ok: true, amount, quantity: qty, stockBefore: before, stockAfter: before + qty };
}

export function sellItems(state, { storeId = state.activeStoreId, requestedItems, source = 'manual' }) {
  const store = getStore(state, storeId);
  if (!store || !Array.isArray(requestedItems) || !requestedItems.length) return { ok: false, reason: 'Добавьте товары в чек.' };
  const lines = [];
  let revenue = 0;
  let cogs = 0;
  let soldUnits = 0;
  let lostUnits = 0;
  for (const entry of requestedItems) {
    const product = state.products.find((p) => p.id === entry.productId);
    const wanted = Math.max(0, Math.floor(Number(entry.quantity)));
    if (!product || !wanted) continue;
    const before = store.stocks[product.id] || 0;
    const qty = Math.min(before, wanted);
    lostUnits += wanted - qty;
    if (!qty) continue;
    const lineRevenue = qty * product.price;
    const lineCost = qty * product.cost;
    store.stocks[product.id] = before - qty;
    revenue += lineRevenue;
    cogs += lineCost;
    soldUnits += qty;
    lines.push({
      productId: product.id, productName: product.name, quantity: qty,
      requestedQuantity: wanted, unitCost: product.cost, unitPrice: product.price,
      totalCost: lineCost, totalRevenue: lineRevenue,
      storeStockDelta: -qty, peerStockDelta: 0,
      stockBefore: before, stockAfter: before - qty,
    });
  }
  state.counters.lostUnits += lostUnits;
  if (!lines.length) return { ok: false, reason: 'out_of_stock', lostUnits };
  const cashBefore = store.cash;
  store.cash += revenue;
  state.counters.soldUnits += soldUnits;
  addOperation(state, {
    type: 'sale', storeId, source, amount: revenue, revenue, cogs, profit: revenue - cogs, cashDelta: revenue, cashBefore, cashAfter: store.cash,
    note: source === 'simulation' ? 'Покупка посетителя' : 'Продажа покупателю', items: lines,
  });
  return { ok: true, revenue, cogs, profit: revenue - cogs, soldUnits, lostUnits, items: lines };
}

export function withdrawOwnerMoney(state, { storeId = state.activeStoreId, amount }) {
  const store = getStore(state, storeId);
  const value = Math.floor(Number(amount));
  if (!store || !Number.isFinite(value) || value <= 0) return { ok: false, reason: 'Введите сумму больше нуля.' };
  if (value > store.cash) return { ok: false, reason: 'not_enough_money', needed: value, available: store.cash };
  const cashBefore = store.cash;
  store.cash -= value;
  state.ownerCash += value;
  addOperation(state, { type: 'withdrawal', storeId, amount: value, cashDelta: -value, cashBefore, cashAfter: store.cash, ownerDelta: value, note: 'Вывод денег владельцу' });
  return { ok: true, amount: value };
}

export function updateProductPrice(state, { productId, price }) {
  const product = state.products.find((p) => p.id === productId);
  const value = Math.floor(Number(price));
  if (!product || !Number.isFinite(value) || value <= 0) return { ok: false, reason: 'Цена должна быть больше нуля.' };
  const before = product.price;
  if (before === value) return { ok: false, reason: 'Цена не изменилась.' };
  product.price = value;
  addOperation(state, {
    type: 'price_update', storeId: state.activeStoreId, amount: 0, cashDelta: 0, cashBefore: getStore(state)?.cash ?? null, cashAfter: getStore(state)?.cash ?? null,
    note: `Цена изменена: ${money(before)} → ${money(value)}`,
    items: [{ productId, productName: product.name, quantity: 0, unitCost: product.cost, unitPrice: value, previousPrice: before, totalCost: 0, totalRevenue: 0, storeStockDelta: 0, peerStockDelta: 0 }],
  });
  return { ok: true, before, after: value };
}

export function createProduct(state, { name, category, cost, price, unit = 'шт.', emoji = '📦' }) {
  const cleanName = String(name || '').trim().slice(0, 60);
  const cleanCategory = String(category || 'Другое').trim().slice(0, 30) || 'Другое';
  const unitCost = Math.floor(Number(cost));
  const salePrice = Math.floor(Number(price));
  if (!cleanName || !Number.isFinite(unitCost) || !Number.isFinite(salePrice) || unitCost <= 0 || salePrice <= unitCost) {
    return { ok: false, reason: 'Укажите название, себестоимость и цену продажи выше себестоимости.' };
  }
  const product = { id: makeId('product'), name: cleanName, category: cleanCategory, unit: unit.slice(0, 12), cost: unitCost, price: salePrice, baseDailyDemand: 3, emoji, tint: 'sand' };
  state.products.push(product);
  for (const store of state.stores) {
    store.stocks[product.id] = 0;
    store.openingStock[product.id] = 0;
  }
  state.settings.learning.weights[product.id] = 1;
  addEvent(state, 'catalog', 'Новая позиция в каталоге', `${product.name} добавлен в ассортимент. Запас пока нулевой, оформите первую поставку.`, { productId: product.id });
  return { ok: true, product };
}

export function setAutomation(state, { enabled, threshold, target, productIds = 'all' }) {
  const min = Math.floor(Number(threshold));
  const max = Math.floor(Number(target));
  if (!Number.isFinite(min) || !Number.isFinite(max) || min < 0 || max <= min || max > 5000) {
    return { ok: false, reason: 'Целевой остаток должен быть больше порога. Максимум — 5 000 единиц.' };
  }
  state.settings.automation = { enabled: Boolean(enabled), threshold: min, target: max, productIds };
  addEvent(state, 'automation-config', enabled ? 'Автопополнение включено' : 'Автопополнение выключено', enabled ? `При остатке ${min} или ниже заказ будет доводить запас до ${max} единиц.` : 'Правило сохранено, новые заказы автоматически создаваться не будут.');
  return { ok: true };
}

export function runAutomation(state, { storeId = state.activeStoreId } = {}) {
  const rule = state.settings.automation;
  if (!rule.enabled) return { checked: 0, ordered: 0, skipped: true };
  const store = getStore(state, storeId);
  if (!store) return { checked: 0, ordered: 0, skipped: true };
  const products = state.products.filter((p) => rule.productIds === 'all' || rule.productIds.includes(p.id));
  let checked = 0;
  let ordered = 0;
  for (const product of products) {
    checked += 1;
    const stock = store.stocks[product.id] || 0;
    if (stock > rule.threshold) continue;
    const quantity = rule.target - stock;
    if (quantity <= 0) continue;
    const result = orderStock(state, { storeId, productId: product.id, quantity, source: 'automation' });
    if (result.ok) ordered += 1;
  }
  if (ordered) addEvent(state, 'automation-summary', 'Проверка правила завершена', `Проверено позиций: ${checked}. Создано поставок: ${ordered}.`, { storeId });
  return { checked, ordered, skipped: false };
}

function randomInt(rng, min, max) {
  return Math.floor(rng() * (max - min + 1)) + min;
}

function chooseWeighted(products, weights, rng, excluded = new Set()) {
  const candidates = products.filter((p) => !excluded.has(p.id));
  if (!candidates.length) return null;
  const total = candidates.reduce((sum, p) => sum + p.baseDailyDemand * (weights[p.id] || 1), 0);
  let point = rng() * total;
  for (const p of candidates) {
    point -= p.baseDailyDemand * (weights[p.id] || 1);
    if (point <= 0) return p;
  }
  return candidates[candidates.length - 1];
}

function updateLearning(state, requestedByProduct, storeCount) {
  const learning = state.settings.learning;
  if (!learning.enabled) return [];
  const changes = [];
  for (const product of state.products) {
    const before = learning.weights[product.id] || 1;
    const observed = (requestedByProduct[product.id] || 0) / Math.max(1, product.baseDailyDemand * storeCount);
    const after = Math.max(MODEL_LIMITS.min, Math.min(MODEL_LIMITS.max, before * (1 - MODEL_LIMITS.alpha) + observed * MODEL_LIMITS.alpha));
    learning.weights[product.id] = Number(after.toFixed(3));
    changes.push({ productId: product.id, productName: product.name, requested: requestedByProduct[product.id] || 0, expected: product.baseDailyDemand * storeCount, before: Number(before.toFixed(3)), after: learning.weights[product.id], delta: Number((learning.weights[product.id] - before).toFixed(3)) });
  }
  learning.sampleDays += 1;
  learning.lastChanges = changes;
  learning.lastUpdatedDay = state.day;
  const strongest = [...changes].sort((a, b) => b.after - a.after)[0];
  addEvent(state, 'learning', 'Спрос обновлён по итогам дня', `Модель обработала ${storeCount} точек. Самый высокий текущий вес: ${strongest.productName} ×${strongest.after.toFixed(2)}. Изменения влияют только на будущие дни.`, { changes });
  return changes;
}

function payExpenses(state, store) {
  const rent = store.stage === 'kiosk' ? 220 : store.stage === 'shop' ? 390 : 520;
  const payroll = store.stage === 'kiosk' ? 180 : store.stage === 'shop' ? 310 : 440;
  const utilities = store.stage === 'kiosk' ? 90 : store.stage === 'shop' ? 150 : 190;
  const total = rent + payroll + utilities;
  const paid = Math.min(store.cash, total);
  const unpaid = total - paid;
  const cashBefore = store.cash;
  store.cash -= paid;
  store.liabilities += unpaid;
  addOperation(state, {
    type: 'expense', storeId: store.id, amount: total, expenseAmount: total, paidAmount: paid,
    unpaidAmount: unpaid, cashDelta: -paid, cashBefore, cashAfter: store.cash, expenseCategory: 'Ежедневные расходы',
    note: `Аренда ${money(rent)}, команда ${money(payroll)}, коммунальные ${money(utilities)}`,
  });
  if (unpaid > 0) addEvent(state, 'warning', 'Не хватило денег на расходы', `${store.name}: начислено ${money(total)}, оплачено ${money(paid)}, долг вырос на ${money(unpaid)}. Новые расходы будут закрываться из будущей кассы.`, { storeId: store.id });
}

function settleLiabilities(state, store) {
  if (store.liabilities <= 0 || store.cash <= 0) return 0;
  const paid = Math.min(store.cash, store.liabilities);
  const cashBefore = store.cash;
  store.cash -= paid;
  store.liabilities -= paid;
  addOperation(state, { type: 'liability_payment', storeId: store.id, amount: paid, cashDelta: -paid, cashBefore, cashAfter: store.cash, liabilityPayment: paid, note: 'Погашение задолженности по расходам' });
  addEvent(state, 'settlement', 'Погашена часть задолженности', `${store.name}: ${money(paid)} направлено на старые обязательства.`, { storeId: store.id });
  return paid;
}

export function runDay(state, { rng = Math.random } = {}) {
  state.day += 1;
  const requestedByProduct = Object.fromEntries(state.products.map((p) => [p.id, 0]));
  let customersToday = 0;
  let soldToday = 0;
  let revenueToday = 0;
  for (const store of state.stores) {
    settleLiabilities(state, store);
    const customerCount = randomInt(rng, 12, 18);
    for (let customer = 0; customer < customerCount; customer += 1) {
      const basketSize = randomInt(rng, 1, Math.min(3, state.products.length));
      const selected = new Set();
      const wanted = [];
      for (let line = 0; line < basketSize; line += 1) {
        const product = chooseWeighted(state.products, state.settings.learning.weights, rng, selected);
        if (!product) break;
        selected.add(product.id);
        const qty = randomInt(rng, 1, 2);
        wanted.push({ productId: product.id, quantity: qty });
        requestedByProduct[product.id] += qty;
      }
      const result = sellItems(state, { storeId: store.id, requestedItems: wanted, source: 'simulation' });
      state.counters.customers += 1;
      customersToday += 1;
      if (result.ok) {
        soldToday += result.soldUnits;
        revenueToday += result.revenue;
      }
    }
    runAutomation(state, { storeId: store.id });
    payExpenses(state, store);
  }
  const learningChanges = updateLearning(state, requestedByProduct, state.stores.length);
  state.dailyStats.push({ day: state.day, customers: customersToday, soldUnits: soldToday, revenue: revenueToday, requestedByProduct: { ...requestedByProduct } });
  addEvent(state, 'day-close', `День ${state.day} завершён`, `Покупателей: ${customersToday}. Продано: ${soldToday} ед. Выручка: ${money(revenueToday)}. ${state.settings.learning.enabled ? 'Спрос обновлён.' : 'Обучение спроса выключено.'}`);
  return { day: state.day, customers: customersToday, soldUnits: soldToday, revenue: revenueToday, requestedByProduct, learningChanges };
}

export function runDays(state, days, { rng = Math.random } = {}) {
  const count = Math.max(1, Math.min(90, Math.floor(Number(days) || 1)));
  const results = [];
  for (let i = 0; i < count; i += 1) results.push(runDay(state, { rng }));
  return results;
}

export function expansionStatus(state) {
  const stage = state.stores.length;
  const companyCash = totalCash(state);
  const sold = state.counters.soldUnits;
  const primaryCash = getStore(state, 'store_1')?.cash || 0;
  if (stage === 1) {
    const fee = 10000;
    const float = 4500;
    const requirements = [
      { label: 'Достичь 3-го игрового дня', current: state.day, target: 3, done: state.day >= 3 },
      { label: 'Продать 75 товаров', current: sold, target: 75, done: sold >= 75 },
      { label: `Иметь ${money(18000)} в кассах`, current: companyCash, target: 18000, done: companyCash >= 18000 },
      { label: `В первой кассе должно быть ${money(fee + float)}`, current: primaryCash, target: fee + float, done: primaryCash >= fee + float },
    ];
    return { name: 'Первый магазин', next: 'Районный магазин', fee, float, transferStock: 6, requirements, ready: requirements.every((r) => r.done), description: 'Больше места, шире ассортимент и отдельный бюджет точки.' };
  }
  if (stage === 2) {
    const fee = 18000;
    const float = 6000;
    const requirements = [
      { label: 'Достичь 8-го игрового дня', current: state.day, target: 8, done: state.day >= 8 },
      { label: 'Продать 220 товаров', current: sold, target: 220, done: sold >= 220 },
      { label: `Иметь ${money(30000)} в кассах`, current: companyCash, target: 30000, done: companyCash >= 30000 },
      { label: `В первой кассе должно быть ${money(fee + float)}`, current: primaryCash, target: fee + float, done: primaryCash >= fee + float },
    ];
    return { name: 'Торговая сеть', next: 'Третья точка', fee, float, transferStock: 5, requirements, ready: requirements.every((r) => r.done), description: 'Третья точка, больше покупателей и общий контур управления.' };
  }
  return { name: 'Сеть работает', next: 'Максимальный уровень открыт', fee: 0, float: 0, transferStock: 0, requirements: [], ready: false, description: 'Все три магазина открыты. Теперь задача — удерживать маржу, наличие и денежный поток.' };
}

export function expandBusiness(state) {
  const offer = expansionStatus(state);
  if (state.stores.length >= 3) return { ok: false, reason: 'Все этапы развития уже открыты.' };
  if (!offer.ready) return { ok: false, reason: 'Пока рано для расширения. Выполните условия и проверьте кассу главной точки.' };
  const source = getStore(state, 'store_1');
  const newStoreNumber = state.stores.length + 1;
  const newStore = {
    id: `store_${newStoreNumber}`, name: newStoreNumber === 2 ? 'Магазин у парка' : 'Магазин на площади',
    stage: newStoreNumber === 2 ? 'shop' : 'network', openedDay: state.day,
    cash: 0, initialCash: 0, stocks: emptyStock(state.products), openingStock: emptyStock(state.products), liabilities: 0,
  };
  const expansionCashBefore = source.cash;
  source.cash -= offer.fee;
  addOperation(state, { type: 'expansion', storeId: source.id, amount: offer.fee, cashDelta: -offer.fee, cashBefore: expansionCashBefore, cashAfter: source.cash, note: `Открытие: ${newStore.name}. Ремонт, оборудование и запуск точки.` });
  state.stores.push(newStore);
  const sourceCashBefore = source.cash;
  const peerCashBefore = newStore.cash;
  source.cash -= offer.float;
  newStore.cash += offer.float;
  addOperation(state, { type: 'cash_transfer', storeId: source.id, peerStoreId: newStore.id, amount: offer.float, cashDelta: -offer.float, peerCashDelta: offer.float, cashBefore: sourceCashBefore, cashAfter: source.cash, peerCashBefore, peerCashAfter: newStore.cash, note: `Оборотный капитал для точки «${newStore.name}»` });
  const transferItems = [];
  for (const product of state.products) {
    const qty = Math.min(Math.floor(offer.transferStock / 2), source.stocks[product.id] || 0);
    if (!qty) continue;
    const sourceBefore = source.stocks[product.id];
    const peerBefore = newStore.stocks[product.id];
    source.stocks[product.id] -= qty;
    newStore.stocks[product.id] += qty;
    transferItems.push({
      productId: product.id, productName: product.name, quantity: qty, unitCost: product.cost, unitPrice: product.price,
      totalCost: qty * product.cost, totalRevenue: 0,
      storeStockDelta: -qty, peerStockDelta: qty, stockBefore: sourceBefore, stockAfter: source.stocks[product.id],
      peerStockBefore: peerBefore, peerStockAfter: newStore.stocks[product.id],
    });
  }
  if (transferItems.length) addOperation(state, { type: 'inventory_transfer', storeId: source.id, peerStoreId: newStore.id, amount: 0, cashDelta: 0, peerCashDelta: 0, note: `Стартовый товар для точки «${newStore.name}»`, items: transferItems });
  let openingDeliveries = 0;
  for (const product of state.products) {
    const missing = Math.max(0, offer.transferStock - (newStore.stocks[product.id] || 0));
    if (!missing) continue;
    const result = orderStock(state, { storeId: newStore.id, productId: product.id, quantity: missing, source: 'opening' });
    if (result.ok) openingDeliveries += 1;
  }
  state.activeStoreId = newStore.id;
  addEvent(state, 'expansion', 'Новая точка открыта', `${newStore.name}: вложено ${money(offer.fee)}, переведено в кассу ${money(offer.float)}, перемещено позиций: ${transferItems.length}, стартовых поставок: ${openingDeliveries}.`, { storeId: newStore.id });
  return { ok: true, store: newStore, fee: offer.fee, float: offer.float, transferredItems: transferItems.length, openingDeliveries };
}

export function resetLearning(state) {
  state.settings.learning.weights = Object.fromEntries(state.products.map((p) => [p.id, 1]));
  state.settings.learning.sampleDays = 0;
  state.settings.learning.lastChanges = [];
  state.settings.learning.lastUpdatedDay = null;
  addEvent(state, 'learning-reset', 'Параметры спроса сброшены', 'Все коэффициенты вернулись к 1.00. История продаж и кассовые операции остались без изменений.');
}

export function setLearningEnabled(state, enabled) {
  state.settings.learning.enabled = Boolean(enabled);
  addEvent(state, 'learning-config', enabled ? 'Адаптация спроса включена' : 'Адаптация спроса приостановлена', enabled ? 'Новые наблюдения будут менять веса будущего спроса.' : 'Веса сохранены, но больше не будут обновляться до включения.');
}

export function computeMetrics(state, { storeId = null, fromDay = 1 } = {}) {
  const operations = state.operations.filter((op) => op.day >= fromDay && (!storeId || op.storeId === storeId || op.peerStoreId === storeId));
  const sales = operations.filter((op) => op.type === 'sale');
  const revenue = sales.reduce((sum, op) => sum + (op.revenue || op.amount || 0), 0);
  const cogs = sales.reduce((sum, op) => sum + (op.cogs || op.items.reduce((v, item) => v + (item.totalCost || 0), 0)), 0);
  const purchases = operations.filter((op) => op.type === 'delivery').reduce((sum, op) => sum + op.amount, 0);
  const operatingExpenses = operations.filter((op) => op.type === 'expense').reduce((sum, op) => sum + (op.expenseAmount ?? op.amount), 0);
  const withdrawals = operations.filter((op) => op.type === 'withdrawal').reduce((sum, op) => sum + op.amount, 0);
  const expansion = operations.filter((op) => op.type === 'expansion').reduce((sum, op) => sum + op.amount, 0);
  const profit = revenue - cogs - operatingExpenses;
  const scopedStores = storeId ? state.stores.filter((s) => s.id === storeId) : state.stores;
  const cash = scopedStores.reduce((sum, s) => sum + s.cash, 0);
  const inventory = inventoryValue(state, storeId);
  const unitsSold = sales.reduce((sum, op) => sum + op.items.reduce((v, item) => v + item.quantity, 0), 0);
  return { revenue, cogs, purchases, operatingExpenses, withdrawals, expansion, profit, cash, inventory, unitsSold, salesCount: sales.length, operationsCount: operations.length };
}

export function reconcileCash(state) {
  const opening = state.stores.reduce((sum, store) => sum + store.initialCash, 0);
  const deltas = state.operations.reduce((sum, op) => sum + (op.cashDelta || 0) + (op.peerCashDelta || 0), 0);
  const expected = opening + deltas;
  const actual = totalCash(state);
  return { opening, deltas, expected, actual, difference: Number((actual - expected).toFixed(6)), ok: Math.abs(actual - expected) < 0.001 };
}

export function reconcileOwnerCash(state) {
  const expected = state.initialOwnerCash + state.operations.reduce((sum, op) => sum + (op.ownerDelta || 0), 0);
  const actual = state.ownerCash;
  return { expected, actual, difference: Number((actual - expected).toFixed(6)), ok: Math.abs(actual - expected) < 0.001 };
}

export function reconcileStock(state) {
  const issues = [];
  for (const store of state.stores) {
    for (const product of state.products) {
      const opening = store.openingStock[product.id] || 0;
      const delta = state.operations.reduce((sum, op) => sum + op.items.filter((item) => item.productId === product.id).reduce((v, item) => {
        if (op.storeId === store.id) v += item.storeStockDelta || 0;
        if (op.peerStoreId === store.id) v += item.peerStockDelta || 0;
        return v;
      }, 0), 0);
      const expected = opening + delta;
      const actual = store.stocks[product.id] || 0;
      if (expected !== actual) issues.push({ storeId: store.id, productId: product.id, expected, actual, difference: actual - expected });
    }
  }
  return { ok: issues.length === 0, issues };
}

export function getStageLabel(stage) {
  return ({ kiosk: 'Ларёк', shop: 'Магазин', network: 'Сетевая точка' })[stage] || 'Магазин';
}

export function getOperationLabel(type) {
  return ({
    sale: 'Продажа', delivery: 'Поставка', expense: 'Расходы', withdrawal: 'Вывод владельцу',
    expansion: 'Открытие точки', cash_transfer: 'Перевод денег', inventory_transfer: 'Перемещение товара',
    liability_payment: 'Погашение долга', price_update: 'Изменение цены',
  })[type] || type;
}
