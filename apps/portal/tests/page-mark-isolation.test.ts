import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';

const MARK_METADATA = [
  /page-marks/,
  /\bStoredPageMarkGroup\b/,
  /\bPageMark(?:Element|Rect|Page)?\b/,
  /\bReportAnnotations\b/,
  /\bshadowHostSelectors\b/,
  /\btestAttribute\b/,
  /\bselector\b/i,
];

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

it.each([
  ['the Reporter Portal', resolve(__dirname, '../src')],
  ['shared UI', resolve(__dirname, '../../../packages/shared-ui/src')],
])('keeps Live annotation mark metadata out of %s', (_name, directory) => {
  const offenders = sourceFiles(directory).flatMap((file) => {
    const source = readFileSync(file, 'utf8');
    return MARK_METADATA.filter((pattern) => pattern.test(source)).map(
      (pattern) => `${file}: ${pattern}`
    );
  });
  expect(offenders).toEqual([]);
});
