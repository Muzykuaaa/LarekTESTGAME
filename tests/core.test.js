import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState, orderStock, sellItems, withdrawOwnerMoney, setAutomation,
  runAutomation, runDays, expandBusiness, reconcileCash, reconcileStock,
  computeMetrics, resetLearning, reconcileOwnerCash, saveState, safeLoadState,
} from '../src/core.js';

const sequence = [0.03, 0.22, 0.4, 0.65, 0.82, 0.96, 0.14, 0.53, 0.75, 0.34];
let sequenceIndex = 0;
const fixed = () => sequence[(sequenceIndex++) % sequence.length];

test('поставка списывает деньги и увеличивает остаток', () => {
  const state = createInitialState();
  const beforeCash = state.stores[0].cash;
  const beforeStock = state.stores[0].stocks.bread;
  const result = orderStock(state, { productId: 'bread', quantity: 5 });
  assert.equal(result.ok, true);
  assert.equal(state.stores[0].cash, beforeCash - 5 * 28);
  assert.equal(state.stores[0].stocks.bread, beforeStock + 5);
  assert.equal(reconcileCash(state).ok, true);
  assert.equal(reconcileStock(state).ok, true);
});

test('заказ без достаточной суммы не меняет ни кассу, ни склад', () => {
  const state = createInitialState();
  const store = state.stores[0];
  store.cash = 10;
  const beforeStock = store.stocks.cheese;
  const result = orderStock(state, { productId: 'cheese', quantity: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'not_enough_money');
  assert.equal(store.cash, 10);
  assert.equal(store.stocks.cheese, beforeStock);
  assert.equal(state.operations.length, 0);
});

test('нельзя продать больше остатка: проводится только доступное количество', () => {
  const state = createInitialState();
  const store = state.stores[0];
  store.stocks.bread = 2;
  store.openingStock.bread = 2;
  const result = sellItems(state, { requestedItems: [{ productId: 'bread', quantity: 5 }] });
  assert.equal(result.ok, true);
  assert.equal(result.soldUnits, 2);
  assert.equal(result.lostUnits, 3);
  assert.equal(store.stocks.bread, 0);
  assert.equal(store.cash, 30000 + 2 * 49);
  assert.equal(reconcileStock(state).ok, true);
  assert.equal(reconcileCash(state).ok, true);
});

test('если товара нет совсем, операция продажи не создаётся', () => {
  const state = createInitialState();
  state.stores[0].stocks.bread = 0;
  state.stores[0].openingStock.bread = 0;
  const result = sellItems(state, { requestedItems: [{ productId: 'bread', quantity: 1 }] });
  assert.equal(result.ok, false);
  assert.equal(state.operations.length, 0);
});

test('вывод владельцу двигает деньги в отдельный кошелёк', () => {
  const state = createInitialState();
  const result = withdrawOwnerMoney(state, { amount: 1250 });
  assert.equal(result.ok, true);
  assert.equal(state.ownerCash, 1250);
  assert.equal(state.stores[0].cash, 28750);
  assert.equal(state.operations[0].type, 'withdrawal');
  assert.equal(reconcileCash(state).ok, true);
  assert.equal(reconcileOwnerCash(state).ok, true);
});

test('правило автопополнения заказывает до целевого остатка и пишет событие', () => {
  const state = createInitialState();
  state.stores[0].stocks.bread = 3;
  state.stores[0].openingStock.bread = 3;
  setAutomation(state, { enabled: true, threshold: 5, target: 12 });
  const result = runAutomation(state);
  assert.equal(result.ordered, 1);
  assert.equal(state.stores[0].stocks.bread, 12);
  assert.equal(state.operations[0].source, 'automation');
  assert.ok(state.events.some((event) => event.kind === 'automation-success'));
  assert.equal(reconcileStock(state).ok, true);
  assert.equal(reconcileCash(state).ok, true);
});

test('неуспешная автоматическая закупка не уводит кассу в минус', () => {
  const state = createInitialState();
  state.stores[0].cash = 0;
  state.stores[0].stocks.bread = 0;
  setAutomation(state, { enabled: true, threshold: 2, target: 10 });
  const beforeOperations = state.operations.length;
  const result = runAutomation(state);
  assert.equal(result.ordered, 0);
  assert.equal(state.stores[0].cash, 0);
  assert.equal(state.stores[0].stocks.bread, 0);
  assert.ok(state.events.some((event) => event.kind === 'automation-failed'));
  assert.equal(state.operations.length, beforeOperations);
});

test('симуляция нескольких дней создаёт поток продаж и адаптирует только будущий спрос', () => {
  const state = createInitialState();
  sequenceIndex = 0;
  const result = runDays(state, 7, { rng: fixed });
  assert.equal(result.length, 7);
  assert.equal(state.day, 8);
  assert.ok(state.operations.length > 50);
  assert.ok(state.settings.learning.sampleDays === 7);
  assert.ok(state.settings.learning.weights.bread > 1);
  assert.ok(state.operations.some((op) => op.type === 'sale' && op.source === 'simulation'));
  assert.equal(reconcileCash(state).ok, true);
  assert.equal(reconcileStock(state).ok, true);
  assert.ok(state.stores.every((s) => s.cash >= 0));
});

test('сброс адаптации меняет веса, но не удаляет историю', () => {
  const state = createInitialState();
  sequenceIndex = 0;
  runDays(state, 2, { rng: fixed });
  const count = state.operations.length;
  const cash = state.stores[0].cash;
  resetLearning(state);
  assert.equal(state.operations.length, count);
  assert.equal(state.stores[0].cash, cash);
  assert.ok(Object.values(state.settings.learning.weights).every((weight) => weight === 1));
  assert.equal(state.settings.learning.sampleDays, 0);
});

test('расширение переводит капитал и товары между точками без потери общей сверки', () => {
  const state = createInitialState();
  state.day = 3;
  state.counters.soldUnits = 80;
  const result = expandBusiness(state);
  assert.equal(result.ok, true);
  assert.equal(state.stores.length, 2);
  assert.equal(state.activeStoreId, 'store_2');
  assert.ok(state.stores[1].cash > 0);
  assert.ok(state.operations.some((op) => op.type === 'cash_transfer'));
  assert.ok(state.operations.some((op) => op.type === 'inventory_transfer'));
  assert.equal(reconcileCash(state).ok, true);
  assert.equal(reconcileStock(state).ok, true);
});

test('расчётная прибыль не вычитает закупку повторно и не включает вывод владельца', () => {
  const state = createInitialState();
  orderStock(state, { productId: 'bread', quantity: 2 });
  sellItems(state, { requestedItems: [{ productId: 'bread', quantity: 1 }] });
  withdrawOwnerMoney(state, { amount: 500 });
  const m = computeMetrics(state);
  assert.equal(m.revenue, 49);
  assert.equal(m.cogs, 28);
  assert.equal(m.withdrawals, 500);
  assert.equal(m.profit, 21);
});

test('состояние восстанавливается после повторной загрузки из localStorage', () => {
  const state = createInitialState();
  orderStock(state, { productId: 'bread', quantity: 3 });
  runDays(state, 1, { rng: fixed });
  const values = new Map();
  const storage = { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.equal(saveState(state, storage), true);
  const restored = safeLoadState(storage);
  assert.equal(restored.day, state.day);
  assert.equal(restored.operations.length, state.operations.length);
  assert.equal(restored.stores[0].cash, state.stores[0].cash);
  assert.equal(restored.settings.learning.sampleDays, state.settings.learning.sampleDays);
  assert.equal(reconcileCash(restored).ok, true);
  assert.equal(reconcileStock(restored).ok, true);
});
