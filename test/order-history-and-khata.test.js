const assert = require('node:assert/strict');
const { test } = require('node:test');
const orders = require('../lib/orders');
const ledger = require('../lib/ledger');

function orderIds(db, filters) {
  return orders.list(db, filters).map((order) => order.id);
}

function khataFixture() {
  return {
    customers: [
      { id: 7, name: 'Test customer', openingBalance: 25, totalBilled: 275, totalSettled: 100, balance: 200 }
    ],
    settlements: [{ id: 40 }],
    nextSettlementId: 41
  };
}

test('order history sorts newest first within a month and leaves the input order intact', () => {
  const db = {
    orders: [
      { id: 1, date: '01/02/2025' },
      { id: 2, date: '15/02/2025' },
      { id: 3, date: '07/02/2025' }
    ]
  };

  assert.deepEqual(orderIds(db), [2, 3, 1]);
  assert.deepEqual(db.orders.map((order) => order.id), [1, 2, 3]);
});

test('order history sorts chronologically across months and years', () => {
  const db = {
    orders: [
      { id: 1, date: '31/12/2024' },
      { id: 2, date: '01/01/2025' },
      { id: 3, date: '02/02/2025' }
    ]
  };

  assert.deepEqual(orderIds(db), [3, 2, 1]);
});

test('order history accepts ISO and slash-format date bounds and includes both endpoints', () => {
  const db = {
    orders: ['09', '10', '11', '12', '13'].map((day, index) => ({
      id: index + 1,
      date: day + '/02/2025'
    }))
  };

  assert.deepEqual(orderIds(db, { from: '2025-02-10', to: '12/02/2025' }), [4, 3, 2]);
});

test('a lower date bound excludes older orders and includes newer orders', () => {
  const db = {
    orders: [
      { id: 1, date: '31/01/2025' },
      { id: 2, date: '15/02/2025' },
      { id: 3, date: '01/03/2025' }
    ]
  };

  assert.deepEqual(orderIds(db, { from: '2025-02-15' }), [3, 2]);
});

test('an upper date bound includes older orders and excludes newer orders', () => {
  const db = {
    orders: [
      { id: 1, date: '31/12/2024' },
      { id: 2, date: '15/01/2025' },
      { id: 3, date: '01/02/2025' }
    ]
  };

  assert.deepEqual(orderIds(db, { to: '2025-01-15' }), [2, 1]);
});

test('a date range spanning a month boundary includes both endpoints', () => {
  const db = {
    orders: [
      { id: 1, date: '31/01/2025' },
      { id: 2, date: '01/02/2025' }
    ]
  };

  assert.deepEqual(orderIds(db, { from: '2025-01-31', to: '2025-02-01' }), [2, 1]);
});

test('order history combines status and search with the date range', () => {
  const db = {
    orders: [
      { id: 1, date: '10/02/2025', customer: 'Test Customer' },
      { id: 2, date: '10/02/2025', customer: 'Test Customer', status: 'cancelled' },
      { id: 3, date: '10/02/2025', customer: 'Someone Else' },
      { id: 4, date: '09/02/2025', customer: 'Test Customer' }
    ]
  };

  assert.deepEqual(orderIds(db, { status: 'completed', search: ' TEST ', from: '2025-02-10' }), [1]);
});

test('a numeric Khata settlement updates the balance and prepends the settlement entry', () => {
  const db = khataFixture();
  const result = ledger.recordSettlement(db, '7', 50.25, 'cash', 'Counter payment');

  assert.equal(result.ok, true);
  assert.equal(db.customers[0].totalSettled, 150.25);
  assert.equal(db.customers[0].balance, 149.75);
  assert.equal(ledger.listCustomers(db)[0].balance, 149.75);
  assert.equal(db.nextSettlementId, 42);
  assert.deepEqual(db.settlements.map((entry) => entry.id), [41, 40]);
  assert.equal(db.settlements[0], result.settlement);
  assert.equal(result.settlement.customerId, 7);
  assert.equal(result.settlement.amount, 50.25);
  assert.equal(result.settlement.mode, 'cash');
  assert.equal(result.settlement.note, 'Counter payment');
});

test('a form string updates the Khata balance and records a numeric payment', () => {
  const db = khataFixture();
  const result = ledger.recordSettlement(db, '7', '50');

  assert.equal(result.ok, true);
  assert.equal(db.customers[0].totalSettled, 150);
  assert.equal(db.customers[0].balance, 150);
  assert.equal(ledger.listCustomers(db)[0].balance, 150);
  assert.equal(result.settlement.amount, 50);
  assert.equal(result.settlement.mode, 'upi');
  assert.equal(result.settlement.note, 'Khata settlement');
});

test('a numeric settlement adds correctly after a form settlement', () => {
  const db = khataFixture();
  ledger.recordSettlement(db, '7', '50');
  const result = ledger.recordSettlement(db, '7', 25);

  assert.equal(result.ok, true);
  assert.equal(result.settlement.amount, 25);
  assert.equal(db.customers[0].totalSettled, 175);
  assert.equal(ledger.listCustomers(db)[0].balance, 125);
});

test('Khata rejects unknown customers and non-positive amounts without changing data', () => {
  const db = khataFixture();

  assert.deepEqual(ledger.recordSettlement(db, '99', 50), {
    ok: false,
    error: 'Customer not found'
  });
  for (const amount of [0, -10, '0', '', 'invalid', Infinity]) {
    assert.deepEqual(ledger.recordSettlement(db, '7', amount), {
      ok: false,
      error: 'Settlement amount must be greater than zero'
    });
  }
  assert.deepEqual(db, khataFixture());
});
