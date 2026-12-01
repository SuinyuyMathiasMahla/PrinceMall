const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
  connectionTimeoutMillis: 15000,
});
// Neon closes idle connections; without this handler that would crash the process.
pool.on('error', (err) => console.error('Database connection error:', err.message));

// PostgreSQL rejects NUL characters and half emoji (e.g. from cutting text with slice).
const clean = (key, value) => (typeof value === 'string' ? value.replace(/\u0000/g, '').replace(/\p{Surrogate}/gu, '�') : value);

// Every row at once, as { name: data }. One query, so it is a consistent snapshot.
async function readAllData(client = pool) {
  const { rows } = await client.query('SELECT name, data FROM app_data');
  return Object.fromEntries(rows.map((row) => [row.name, row.data]));
}

async function readData(name, fallback) {
  const { rows } = await pool.query('SELECT data FROM app_data WHERE name = $1', [name]);
  return rows.length ? rows[0].data : fallback;
}

async function writeData(name, data, client = pool) {
  await client.query(
    `INSERT INTO app_data (name, data, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (name)
     DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [name, JSON.stringify(data, clean)]
  );
}

module.exports = { pool, readData, readAllData, writeData };
