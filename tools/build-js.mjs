import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(toolsDir, '..');
const jsDir = path.join(root, 'src/js');
const outputPath = path.join(jsDir, 'bundle.js');

export const modules = [
  'core/i18n-dictionary.js',
  'core/i18n.js',
  'core/state.js',
  'render/frame.js',
  'ui/layout.js',
  'ui/feedback.js',
  'ui/startup-actions.js',
  'ui/transport.js',
  'ui/editor-dialog.js',
  'ui/texture-image-editor-rgb-adjustment.js',
  'ui/texture-image-editor-state.js',
  'ui/texture-image-editor-tabs.js',
  'ui/texture-image-editor-preview-zoom.js',
  'ui/texture-image-editor-history.js',
  'ui/texture-image-editor-preview-render.js',
  'ui/texture-image-editor-crop-math.js',
  'ui/texture-image-editor-crop-pointers.js',
  'ui/texture-image-editor-crop-interactions.js',
  'ui/texture-image-editor-frame-edit.js',
  'ui/texture-image-editor-window.js',
  'ui/texture-image-editor.js',
  'ui/app-shell.js',
];

export async function runBuildJs({ checkOnly = false } = {}) {
  let eol = '\n';
  const bundledLines = [
    '// ============================================================================',
    '// bundle.js - GENERATED JAVASCRIPT BUNDLE',
    '// Source modules and order: see tools/build-js.mjs.',
    '// Rebuild with: npm run build:js',
    '// ============================================================================',
    ''
  ];

  for (const relPath of modules) {
    const filePath = path.join(jsDir, relPath);
    const content = await readFile(filePath, 'utf8');
    eol = content.includes('\r\n') ? '\r\n' : eol;
    bundledLines.push(
      `// --- BEGIN ${relPath} ---`,
      content.replace(/\r?\n$/, ''),
      `// --- END ${relPath} ---`,
      ''
    );
  }

  const bundle = bundledLines.join(eol);

  if (checkOnly) {
    let existing = '';
    try {
      existing = await readFile(outputPath, 'utf8');
    } catch {
      console.error('bundle.js is missing. Run "npm run build:js".');
      process.exit(1);
    }

    if (existing !== bundle) {
      console.error('bundle.js is out of sync with src/js modules. Run "npm run build:js".');
      process.exit(1);
    }

    console.log('JS modules and generated bundle.js are in sync.');
    process.exit(0);
  }

  await writeFile(outputPath, bundle, 'utf8');
  console.log(`Built bundle.js from ${modules.length} JS modules.`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await runBuildJs({ checkOnly: process.argv.includes('--check') });
}
