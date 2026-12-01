const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
});

async function readData(name, fallback) {
  const { rows } = await pool.query('SELECT data FROM app_data WHERE name = $1', [name]);
  return rows.length ? rows[0].data : fallback;
}

async function writeData(name, data) {
  await pool.query(
    `INSERT INTO app_data (name, data, updated_at)
     VALUES ($1, $2, now())
     ON CONFLICT (name)
     DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [name, JSON.stringify(data)]
  );
}

module.exports = { pool, readData, writeData };
