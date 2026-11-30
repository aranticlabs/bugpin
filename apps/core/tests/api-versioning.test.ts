import { expect, it } from 'bun:test';
import { resolve } from 'node:path';

it('applies every API rule to the unversioned and the /api/v2 form in an isolated process', async () => {
  const child = Bun.spawn(
    [process.execPath, 'test', resolve(import.meta.dir, './fixtures/api-versioning-cases.ts')],
    { env: { ...process.env, NODE_ENV: 'test' }, stdout: 'pipe', stderr: 'pipe' }
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  expect(code, stdout + stderr).toBe(0);
}, 30000);
