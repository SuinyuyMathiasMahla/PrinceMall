// Copies the old data/*.json files into the database, one row per file.
// Run with: node --env-file=.env scripts/import-data.js
// Running it again overwrites the database rows with the contents of the files.
const fs = require('fs');
const path = require('path');
const { pool, writeData } = require('../db');

const DATA_DIR = path.join(__dirname, '..', 'data');

(async () => {
  const files = fs.existsSync(DATA_DIR) ? fs.readdirSync(DATA_DIR).filter((f) => f.endsWith('.json')) : [];
  if (!files.length) console.log('Nothing to import: the data/ folder is missing or has no .json files.');
  for (const file of files) {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
    } catch (err) {
      console.log(`SKIPPED  ${file}: not valid JSON (${err.message})`);
      continue;
    }
    try {
      await writeData(path.basename(file, '.json'), data);
      console.log(`imported ${file}`);
    } catch (err) {
      console.error(`FAILED   ${file}: ${err.message}`);
      process.exitCode = 1;
    }
  }
  await pool.end();
})();
