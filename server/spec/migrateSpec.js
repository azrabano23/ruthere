import { schemaStatements, applySchema } from '../src/db/migrate.js';

describe('schema applied on startup', () => {
  const statements = schemaStatements();
  const quiet = { log() {}, error() {} };

  it('splits schema.sql into statements with the comments removed', () => {
    expect(statements.length).toBeGreaterThan(10);
    expect(statements.every((s) => !s.includes('--') && !s.includes(';'))).toBeTrue();
  });

  it('includes the emergency contact email column the profile page saves', () => {
    expect(statements).toContain('alter table users add column if not exists emergency_contact_email text');
  });

  it('includes google_sub so Google sign-in can link an existing email-code account', () => {
    expect(statements).toContain('alter table users add column if not exists google_sub text');
  });

  // The server runs every statement on each start, so each one must be safe to run again.
  // A plain "create table" or "add column" here would fail on every boot after the first.
  it('only contains statements that are safe to run again', () => {
    const rerunnable = /^(create\s+(unique\s+)?(table|index|extension)\s+if\s+not\s+exists|alter\s+table\s+\w+\s+add\s+column\s+if\s+not\s+exists)\b/i;
    const unsafe = statements.filter((s) => !rerunnable.test(s));
    expect(unsafe).toEqual([]);
  });

  it('runs every statement in order and keeps going after one fails', async () => {
    const ran = [];
    const pool = { async query(sql) { ran.push(sql); if (sql === 'b') throw new Error('permission denied'); } };
    const failed = await applySchema(pool, ['a', 'b', 'c'], quiet);
    expect(ran).toEqual(['a', 'b', 'c']);
    expect(failed).toBe(1);
  });

  it('reports zero failures when everything applies', async () => {
    const pool = { async query() {} };
    expect(await applySchema(pool, statements, quiet)).toBe(0);
  });
});
