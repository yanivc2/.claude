// בעלים 02/12: "אני רוצה שלמי שיש גישה ללוח בקרה יהיה רובריקה עם סגירות אחרונות שהמזכירה תוכל להשוות בין
// הסגירה שנעשתה בחנות לבין הכסף וה-Z שהיא מקבלת". מיקום (תשובת הבעלים): "ראשונה אחרי החיפוש". תוכן: "אותה
// טבלה + השוואה ל-Z" — מגירה שבסגירה מול המגירה שבדוח ה-Z שהוזן, והמזומן שנספר מול שקיות ההפקדה שהוצהרו.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { freshDb, owner, secretary, firstStore } from './helpers.js';
import { listZClosings, withZReportCompare } from '../src/services/zclosing.js';
import { createApp } from '../src/app.js';
import { createSession } from '../src/lib/auth.js';

async function world() {
  const x = await freshDb();
  const ow = await owner(x);
  const store = await firstStore(x);
  const other = (await x.one('SELECT * FROM stores WHERE id <> ? ORDER BY id LIMIT 1', [store.id]))
    || { id: Number((await x.run('INSERT INTO stores (company_id, name) VALUES (?, ?)', [store.company_id, 'סניף אחר'])).lastInsertRowid) };
  const closing = async (storeId, z, drawer, counted, expenses = 0) => Number((await x.run(
    `INSERT INTO z_closings (employee_first, employee_last, store_id, z_number, drawer_cash, ended_at, total_cash, total_expenses, grand_total)
     VALUES ('נופר', 'כהן', ?, ?, ?, '01/12 22:00', ?, ?, ?)`,
    [storeId, z, drawer, counted, expenses, counted + expenses])).lastInsertRowid);
  const zreport = async (storeId, z, drawer) => Number((await x.run(
    "INSERT INTO z_reports (store_id, z_number, z_date, daily_total, drawer_cash, created_by) VALUES (?, ?, '2026-12-01', 0, ?, ?)",
    [storeId, z, drawer, ow.id])).lastInsertRowid);
  const bag = (storeId, zid, bagNo, amount) => x.run(
    "INSERT INTO deposits (store_id, z_report_id, deposit_date, bag_number, amount, deposited, created_by) VALUES (?, ?, '2026-12-01', ?, ?, 0, ?)",
    [storeId, zid, bagNo, amount, ow.id]);
  const page = async (user, storeId) => {
    const server = createApp().listen(0); await once(server, 'listening');
    try {
      const cookie = `session=${createSession(user.id)}${storeId ? `; ap_store=${storeId}` : ''}`;
      const res = await fetch(`http://127.0.0.1:${server.address().port}/`, { headers: { cookie }, redirect: 'manual' });
      return { status: res.status, html: await res.text() };
    } finally { server.close(); }
  };
  return { x, ow, store, other, closing, zreport, bag, page };
}

test('each closing gets the Z report of the same store and Z number, with its declared bags', async () => {
  const { x, store, other, closing, zreport, bag } = await world();
  const a = await closing(store.id, '2240', 100000, 95000, 5000); // Z entered, two bags = counted
  const b = await closing(store.id, '2241', 80000, 80000);         // Z not entered yet
  const c = await closing(other.id, '2240', 50000, 50000);         // same Z number, other store
  const zr = await zreport(store.id, '2240', 100000);
  await bag(store.id, zr, '216400001', 60000);
  await bag(store.id, zr, '216400002', 35000);
  const rows = await withZReportCompare(await listZClosings({ limit: 10 }, x), x);
  const by = new Map(rows.map((r) => [Number(r.id), r]));
  assert.deepEqual(by.get(a).zr, { id: zr, z_date: '2026-12-01', drawer_cash: 100000, deposit_total: 95000, deposit_count: 2 });
  assert.equal(by.get(b).zr, null, 'not entered yet');
  assert.equal(by.get(c).zr, null, 'a Z number of another store is not this closing');
});

test('a Z entered twice: the newest one is compared; a Z without bags says so', async () => {
  const { x, store, closing, zreport } = await world();
  const id = await closing(store.id, '3000', 70000, 70000);
  await zreport(store.id, '3000', 69000);
  const newer = await zreport(store.id, '3000', 70000);
  const [row] = (await withZReportCompare(await listZClosings({ limit: 10 }, x), x)).filter((r) => Number(r.id) === id);
  assert.equal(row.zr.id, newer);
  assert.equal(row.zr.deposit_count, 0);
});

test('dashboard: the card sits first after the search, and shows match / shortage / not entered', async () => {
  const { store, ow, closing, zreport, bag, page } = await world();
  await closing(store.id, '2240', 100000, 95000, 5000);
  const zr = await zreport(store.id, '2240', 100000);
  await bag(store.id, zr, '216400001', 90000); // 50 short of what was counted
  await closing(store.id, '2241', 80000, 80000);
  const { status, html } = await page(ow, store.id);
  assert.equal(status, 200);
  const card = html.indexOf('id="recent-closings"');
  assert.ok(card > 0, 'the card is on the dashboard');
  assert.ok(card > html.indexOf('lookup-tile'), 'after the search');
  assert.ok(card < html.indexOf('id="unmatched-cash"'), 'before "שולם מהפדיון"');
  const section = html.slice(card, html.indexOf('id="unmatched-cash"'));
  assert.match(section, /<h2[^>]*>סגירות אחרונות<\/h2>/);
  assert.match(section, /מגירה ב-Z שהוזן/);
  assert.match(section, /href="\/reports\/zreports\/\d+">₪1,000\.00<\/a>/);
  assert.match(section, /✓ תואם</);
  assert.match(section, /חוסר <span dir="ltr">-₪50\.00/);
  assert.match(section, /טרם הוזן/);
  assert.ok(!/\/zclosing\/\d+\/delete/.test(section), 'no edit/delete on the dashboard — those live on סגירת Z');
});

test('the secretary sees it too, and only the active store', async () => {
  const { x, store, other, closing, page } = await world();
  const sec = await secretary(x);
  // מזכירה עם גישה לשתי החנויות — החנות הפעילה היא שמצמצמת.
  for (const cid of new Set([store.company_id, other.company_id ?? store.company_id])) {
    await x.run('INSERT INTO user_companies (user_id, company_id) VALUES (?, ?)', [sec.id, cid]);
  }
  await closing(store.id, '5001', 10000, 10000);
  await closing(other.id, '7007', 10000, 10000);
  const { status, html } = await page(sec, store.id);
  assert.equal(status, 200);
  const section = html.slice(html.indexOf('id="recent-closings"'), html.indexOf('id="unmatched-cash"'));
  assert.match(section, />5001</);
  assert.ok(!/>7007</.test(section), 'another store\'s closing is not shown under the active store');
});
