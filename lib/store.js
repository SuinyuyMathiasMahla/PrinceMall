'use strict';
// The app's data lives in Neon PostgreSQL, one row per collection (see ../db.js).
// Route code works on an in-memory copy (`db`): the copy is loaded just before a
// handler runs, and changed collections are written back before the response is sent.

const { pool, readAllData, writeData } = require('../db');

const DEFAULTS = {
  products: [],
  users: [],
  sessions: {},
  carts: {},          // { "u:<userId>" | "s:<sid>": { items: [...], coupon } }
  orders: [],
  vendors: [],
  reviews: [],
  wishlists: {},      // { userId: [productId] }
  coupons: [],
  notifications: [],
  tickets: [],
  conversations: [],
  categories: [],
  ads: [],
  pages: [],
  audit: [],
  payouts: [],
  newsletter: [],
  tokens: {},         // password-reset / email-verify tokens (stored hashed)
};

const SETTINGS_DEFAULTS = {
  siteName: 'PrinceMall',
  currency: 'FCFA',
  taxRate: 0.05,
  freeShippingThreshold: 100000,
  defaultCommission: 0.10,
  pointsPerThousand: 1,
};

// Any fixed number: every instance of the app uses it to take turns when writing.
const WRITE_LOCK = 727104;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const db = {};
let dirty = new Set();   // collections passed to save() since the data was loaded

// Replace the in-memory copy with what was just read from the database.
function use(stored) {
  for (const name of Object.keys(DEFAULTS)) db[name] = name in stored ? stored[name] : clone(DEFAULTS[name]);
  db.settings = { ...SETTINGS_DEFAULTS, ...stored.settings };
  dirty = new Set();
}

// Mark a collection as changed. It is written when the surrounding transaction commits.
function save(name) {
  dirty.add(name);
}

// Kept for callers that used to batch frequent writes: everything is written per request now.
const saveSoon = save;

function saveAll() {
  for (const name of Object.keys(db)) save(name);
}

// Load the data and run `work` without the write lock (for reading requests).
// Resolves to true if `work` tried to save something, so the caller must redo it in transaction().
// `work` must do all its changes before its first real wait.
async function read(work) {
  use(await readAllData());
  const pending = work();
  const wantsToWrite = dirty.size > 0;
  await pending;
  return wantsToWrite;
}

// Within one server process, writers queue here instead of each holding a database connection.
let queue = Promise.resolve();

// Load the data, run `work`, and write the changes, all in one database transaction.
// `work` resolves to false if the request failed on purpose (wrong password, invalid input):
// then only what it explicitly passed to save() is kept. Otherwise every changed collection is.
// If anything throws, nothing is written.
function transaction(work) {
  const run = queue.then(() => commit(work));
  queue = run.catch(() => {});
  return run;
}

async function commit(work) {
  const client = await pool.connect();
  let broken;
  try {
    // One round trip: start the transaction and take the write lock.
    await client.query(`BEGIN; SET LOCAL lock_timeout = '20s'; SELECT pg_advisory_xact_lock(${WRITE_LOCK})`);
    use(await readAllData(client));
    const before = new Map(Object.keys(db).map((name) => [name, JSON.stringify(db[name])]));
    const ok = await work();
    // Collected straight away, before another request can replace the in-memory copy.
    const names = ok === false ? [...dirty] : Object.keys(db);
    const changed = names.filter((name) => JSON.stringify(db[name]) !== before.get(name)).map((name) => [name, db[name]]);
    for (const [name, data] of changed) await writeData(name, data, client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch((rollbackError) => { broken = rollbackError; });
    throw err;
  } finally {
    client.release(broken);
  }
}

// Size of each stored collection, for the admin System page.
function storageInfo() {
  const files = Object.keys(db).map((name) => ({ name, size: Buffer.byteLength(JSON.stringify(db[name])) }));
  return { total: files.reduce((sum, f) => sum + f.size, 0), files: files.sort((a, b) => b.size - a.size).slice(0, 8) };
}

module.exports = { db, save, saveSoon, saveAll, read, transaction, storageInfo };
