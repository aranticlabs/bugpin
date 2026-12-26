import { afterEach, beforeEach, expect, it } from 'bun:test';
import { getDb, initSchema } from '../../src/database/database';
import { openPortalDatabase } from './helpers';

let close: () => void;

beforeEach(async () => {
  close = await openPortalDatabase();
  getDb().exec(`
    INSERT INTO projects (id, name, api_key_hash, api_key_prefix) VALUES ('p', 'Project', 'hash', 'prefix');
    INSERT INTO reports (id, project_id, title, metadata) VALUES
      ('old', 'p', 'Old', '{}'), ('keep', 'p', 'Keep', '{}');
    INSERT INTO reporter_auth_tokens (id, token_hash, email, purpose, source, report_id, expires_at) VALUES
      ('a', 'a', 'a@example.com', 'login', 'confirmation', 'old', datetime('now', '+1 day')),
      ('b', 'b', 'b@example.com', 'login', 'invitation', 'old', datetime('now', '+1 day')),
      ('c', 'c', 'c@example.com', 'login', 'confirmation', 'keep', datetime('now', '+1 day')),
      ('d', 'd', 'd@example.com', 'login', 'request', NULL, datetime('now', '+15 minutes'));
  `);
});

afterEach(() => close());

it('uses the partial token index for report deletion and clears only matching links', () => {
  const db = getDb();
  const plan = db
    .query<{ detail: string }, [string]>('EXPLAIN QUERY PLAN DELETE FROM reports WHERE id = ?')
    .all('old');
  expect(plan.map(({ detail }) => detail)).toContainEqual(
    expect.stringMatching(/SEARCH reporter_auth_tokens .*idx_reporter_auth_tokens_report/)
  );
  expect(
    db
      .query(
        "SELECT partial FROM pragma_index_list('reporter_auth_tokens') WHERE name = 'idx_reporter_auth_tokens_report'"
      )
      .get()
  ).toEqual({ partial: 1 });

  db.run('DELETE FROM reports WHERE id = ?', ['old']);
  expect(db.query('SELECT id, report_id FROM reporter_auth_tokens ORDER BY id').all()).toEqual([
    { id: 'a', report_id: null },
    { id: 'b', report_id: null },
    { id: 'c', report_id: 'keep' },
    { id: 'd', report_id: null },
  ]);
});

it('can retry index creation on an existing database after running out of space', async () => {
  const db = getDb();
  const tokens = db.query('SELECT * FROM reporter_auth_tokens ORDER BY id').all();
  db.exec('DROP INDEX idx_reporter_auth_tokens_report; VACUUM');
  const { page_count } = db.query<{ page_count: number }, []>('PRAGMA page_count').get()!;
  db.exec(`PRAGMA max_page_count = ${page_count}`);
  await expect(initSchema()).rejects.toMatchObject({ code: 'SQLITE_FULL' });
  const index = db.query(
    "SELECT name FROM sqlite_schema WHERE name = 'idx_reporter_auth_tokens_report'"
  );
  expect(index.get()).toBeNull();
  expect(db.query('SELECT * FROM reporter_auth_tokens ORDER BY id').all()).toEqual(tokens);

  db.exec(`PRAGMA max_page_count = ${page_count + 100}`);
  await initSchema();
  expect(index.get()).not.toBeNull();
  expect(db.query('SELECT * FROM reporter_auth_tokens ORDER BY id').all()).toEqual(tokens);
  expect(db.query('PRAGMA foreign_key_check').all()).toEqual([]);
});
