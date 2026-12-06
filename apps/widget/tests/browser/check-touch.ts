import { chromium } from 'playwright-core';

const checks = [
  { entry: 'annotation-touch.tsx', passed: 'Mouse drag passed after touchend and touchcancel.' },
  {
    entry: 'annotation-shapes.tsx',
    passed: 'Arrow endpoints stayed editable through export, undo and redo.',
  },
  {
    entry: 'line-handles.ts',
    passed: 'Touch picked the nearest handle on a short line.',
  },
  {
    entry: 'frosted-edges.ts',
    passed: 'The blur stayed opaque at the edges of the screenshot.',
  },
  {
    entry: 'annotation-redaction.tsx',
    passed:
      'The blur region hid fine detail, kept its size when rotated and followed a multi-selection.',
  },
];

const browser = await chromium.launch();
try {
  for (const { entry, passed } of checks) {
    const bundle = await Bun.build({
      entrypoints: [`${import.meta.dir}/${entry}`],
      target: 'browser',
    });
    if (!bundle.success) throw new Error(bundle.logs.map((log) => log.message).join('\n'));

    const page = await browser.newPage();
    await page.addScriptTag({ content: await bundle.outputs[0].text() });
    await page.locator('html[data-result], html[data-error]').waitFor();
    const error = await page.locator('html').getAttribute('data-error');
    if (error !== null) throw new Error(`${entry}: ${error}`);
    console.log(passed);
    await page.close();
  }
} finally {
  await browser.close();
}
