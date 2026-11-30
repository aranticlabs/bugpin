import { existsSync } from 'fs';
import { rename, rm } from 'fs/promises';
import { dirname, relative, resolve, sep } from 'path';

const declarationRoot = resolve(import.meta.dir, '../dist');

// tsc mirrors the source tree below the common root of the widget and shared sources, which is
// the repository root. The package publishes them as dist/widget and dist/shared instead.
const emittedTrees = [
  { from: 'apps/widget/src', to: 'widget' },
  { from: 'packages/shared/src', to: 'shared' },
];

for (const { from, to } of emittedTrees) {
  const source = resolve(declarationRoot, from);
  const target = resolve(declarationRoot, to);
  if (!existsSync(source)) {
    throw new Error(
      `Declarations not found at ${source}; run tsc --project tsconfig.build.json first`
    );
  }
  await rm(target, { recursive: true, force: true });
  await rename(source, target);
}

for (const { from } of emittedTrees) {
  await rm(resolve(declarationRoot, from.split('/')[0]), { recursive: true, force: true });
}

const declarationFiles = await Array.fromAsync(
  new Bun.Glob('**/*.d.ts').scan({ cwd: declarationRoot, absolute: true })
);

let rewrittenImportCount = 0;

for (const filePath of declarationFiles) {
  const content = await Bun.file(filePath).text();
  const rewritten = content.replace(
    /(['"])@shared\/([^'"]+)\1/g,
    (_match: string, quote: string, modulePath: string) => {
      const moduleName = modulePath.replace(/\.js$/, '');
      if (!existsSync(resolve(declarationRoot, 'shared', `${moduleName}.d.ts`))) {
        throw new Error(`No declaration for @shared/${modulePath} imported in ${filePath}`);
      }
      const targetPath = resolve(declarationRoot, 'shared', `${moduleName}.js`);
      const relativePath = relative(dirname(filePath), targetPath).split(sep).join('/');
      const specifier = relativePath.startsWith('.') ? relativePath : `./${relativePath}`;
      rewrittenImportCount += 1;
      return `${quote}${specifier}${quote}`;
    }
  );

  if (/['"]@shared\//.test(rewritten)) {
    throw new Error(`Unresolved declaration alias in ${filePath}`);
  }

  if (/['"](?:\.\.\/)+(?:apps|packages)\//.test(rewritten)) {
    throw new Error(`Declaration import points outside the package layout in ${filePath}`);
  }

  if (rewritten !== content) {
    await Bun.write(filePath, rewritten);
  }
}

console.info(`Rewrote ${rewrittenImportCount} declaration alias imports.`);
