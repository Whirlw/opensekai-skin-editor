import { readFile, writeFile, mkdir, cp, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, 'dist/live');
await mkdir(out, {recursive: true});
const read = name => readFile(path.join(root, name), 'utf8');
// JSZip's browser polyfill normally installs setImmediate on window. Supply a
// private CommonJS environment and scheduler so importing this module has no host side effects.
const zip = `const JSZip = (() => {
  const module = {exports: {}}, exports = module.exports;
  const setImmediate = (fn, ...args) => setTimeout(fn, 0, ...args);
  const global = {Promise, setImmediate}, self = global, window = global;
  ${await read('vendor/jszip.min.js')}
  return module.exports;
})();`;
const names = ['catalog', 'schema', 'archive', 'score', 'reference', 'result-clips', 'particles',
  'effect-surface', 'hit-particles', 'sprite-raster', 'scene'];
const sources = await Promise.all(names.map(n => read('src/atlas/' + n + '.js')));
const images = [];
async function copyImages(dir = '') {
  for (const entry of await readdir(path.join(root, 'assets/atlas', dir), {withFileTypes:true})) {
    const name = path.posix.join(dir, entry.name);
    if (entry.isDirectory()) await copyImages(name);
    else if (name.endsWith('.png') && !name.endsWith('/demo-jacket.png')) {
      images.push(name);
      await cp(path.join(root, 'assets/atlas', name), path.join(out, name));
    }
  }
}
await copyImages();
await writeFile(path.join(out, 'atlas-live.js'), [zip, ...sources,
  'const builtinImageFiles = ' + JSON.stringify(images.sort()) + ';',
  await read('src/live/next-rush.js'), await read('src/live/atlas-live.mjs')].join('\n'));
for (const file of ['LICENSE', 'THIRD_PARTY_NOTICES.md', 'assets/atlas/LICENSE-OpenSekai.txt', 'src/live/example.html', 'src/live/README.md'])
  await cp(path.join(root, file), path.join(out, path.basename(file)));
console.log('Built dist/live/atlas-live.js and ' + images.length + ' PNG assets.');
