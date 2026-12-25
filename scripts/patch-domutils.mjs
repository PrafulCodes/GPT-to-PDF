import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const packagePath = fileURLToPath(
  new URL('../node_modules/domutils/package.json', import.meta.url)
);

const entryPath = fileURLToPath(
  new URL('../node_modules/domutils/dist/index.js', import.meta.url)
);

const pkg = JSON.parse(fs.readFileSync(packagePath, 'utf8'));

if (
  pkg.version !== '4.1.2' ||
  pkg.type !== 'module' ||
  pkg.main !== './dist/index.js'
) {
  throw new Error(
    'Unexpected domutils version or layout. Review compatibility patch.'
  );
}

const require = createRequire(entryPath);
const handler = require('domhandler');

if (typeof handler.isTag !== 'function') {
  throw new Error('Required domhandler.isTag export is unavailable.');
}

// Temporary compatibility for cheerio-select 2 and css-select 5.
// Remove when upstream versions support domutils 4 directly.
const patch = "export { isTag } from 'domhandler';";

const expected = [
  'export * from "./feeds.js";',
  'export * from "./helpers.js";',
  'export * from "./legacy.js";',
  'export * from "./manipulation.js";',
  'export * from "./querying.js";',
  'export * from "./stringify.js";',
  'export * from "./traversal.js";',
  '//# sourceMappingURL=index.js.map'
].join('\n');

const source = fs.readFileSync(entryPath, 'utf8')
  .replace(/\r\n/g, '\n')
  .trim();

if (source === `${expected}\n${patch}`) {
  console.log('domutils compatibility already applied.');
} else if (source === expected) {
  fs.writeFileSync(entryPath, `${expected}\n${patch}\n`, 'utf8');
  console.log('domutils compatibility applied successfully.');
} else {
  throw new Error(
    'Unexpected domutils entry contents. Refusing to modify dependency.'
  );
}

const domutils = await import('domutils');

if (typeof domutils.isTag !== 'function') {
  throw new Error('domutils compatibility verification failed.');
}
