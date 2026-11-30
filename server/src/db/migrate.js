// Applies schema.sql to the live database every time the server starts.
// Every statement in schema.sql is written to be safe to run again ("if not exists"),
// so this only adds what is missing, such as a column or table added after the database
// was first set up. Before this, new columns only reached production when someone ran
// `npm run db:schema` by hand, and saving an emergency contact email failed with
// 'column "emergency_contact_email" does not exist'.
import { readFileSync } from 'node:fs';

const SCHEMA_URL = new URL('./schema.sql', import.meta.url);

/** Splits schema.sql into single statements, dropping comments and blank lines. */
export function schemaStatements(sql = readFileSync(SCHEMA_URL, 'utf8')) {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Runs each statement on its own, so one failure (for example a host that won't let us
 * create an extension that already exists) is logged and the rest still apply.
 * Returns how many statements failed.
 */
export async function applySchema(pool, statements = schemaStatements(), log = console) {
  let failed = 0;
  for (const statement of statements) {
    try {
      await pool.query(statement);
    } catch (err) {
      failed += 1;
      log.error(`[db] schema statement failed: ${err.message}\n  ${statement.split('\n')[0]}`);
    }
  }
  if (failed === 0) log.log(`[db] schema up to date (${statements.length} statements)`);
  return failed;
}
