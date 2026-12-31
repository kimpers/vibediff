import { build } from 'esbuild';
import { structuredPatch } from 'diff';
import { renderMermaidSVG } from 'beautiful-mermaid';
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript.js';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { replay } from '../sample/replay.ts';

const read = path => readFileSync(path, 'utf8');

// Generate the review from the files that the sample tests exercise. Keep every
// context row so old lines, new lines and comments share a stable coordinate.
function patch(path) {
  const baseFile = 'sample/base/' + path;
  const base = existsSync(baseFile) ? read(baseFile) : '';
  const head = read('sample/head/' + path);
  const { hunks } = structuredPatch(path, path, base, head, '', '', { context: Infinity });
  if (hunks.length !== 1) throw new Error('Expected one complete patch for ' + path);
  let left = 0,
    right = 0;
  const rows = hunks[0].lines.map(line => {
    const text = line.slice(1);
    return {
      old: line[0] === '+' ? null : ++left,
      new: line[0] === '-' ? null : ++right,
      text,
      html: Prism.highlight(text, Prism.languages.typescript, 'typescript'),
    };
  });
  if (
    rows
      .filter(row => row.new)
      .map(row => row.text + '\n')
      .join('') !== head ||
    rows
      .filter(row => row.old)
      .map(row => row.text + '\n')
      .join('') !== base
  ) {
    throw new Error('Incomplete patch for ' + path);
  }
  return [path, rows];
}

function diagram(source) {
  // Diagrams are fixed, locally authored Mermaid. Strip the renderer's optional
  // font import and limit its style rules to the diagram it lives in.
  const svg = renderMermaidSVG(source, {
    transparent: true,
    padding: 12,
    layerSpacing: 38,
    nodeSpacing: 18,
    bg: 'var(--panel)',
    fg: 'var(--ink)',
    accent: 'var(--brand)',
    line: 'var(--quiet)',
    surface: 'var(--soft)',
    border: 'var(--stroke)',
  })
    .replace(/@import[^\n]*/g, '')
    .replace('  svg {', '  .mermaid-view svg {')
    .replace('  text {', '  .mermaid-view text {');
  return { source, svg };
}

const files = readdirSync('sample/head', { recursive: true }).filter(path => path.endsWith('.ts'));
const structure = `flowchart LR
    service(createService) --> cache(ThumbnailCache)
    events(onAssetChange) --> cache
    cache --> flight(SingleFlight)`;
const fixture = {
  patch: Object.fromEntries(files.map(patch)),
  structure: diagram(structure),
  compact: diagram(structure.replace('flowchart LR', 'flowchart TD')),
  sequence: diagram(`sequenceDiagram
    participant UI as Client
    participant C as Cache
    participant F as SingleFlight
    participant R as Renderer
    UI->>C: get(fox)
    C->>F: run(fox)
    F->>R: start old render
    UI->>C: invalidate(fox)
    C->>F: forget(fox)
    UI->>C: get(fox)
    C->>F: run(fox)
    F->>R: start fresh render
    R-->>C: white (fresh)
    R-->>C: orange (late)
    UI->>C: get(fox) again
    C-->>UI: stale orange`),
  results: { oldFirst: await replay(false), freshFirst: await replay(true) },
};
const { outputFiles } = await build({
  entryPoints: ['src/prototype/main.tsx', 'src/prototype/study.css'],
  bundle: true,
  write: false,
  outdir: 'dist',
  minify: true,
  target: 'es2022',
  legalComments: 'none',
  define: { __FIXTURE__: JSON.stringify(fixture) },
});
const output = suffix => outputFiles.find(file => file.path.endsWith(suffix)).text;
const script = output('.js').replaceAll('</script', '<\\/script');
const css = output('.css');

const fontNames = ['inter', 'newsreader', 'jetbrains-mono'];
const fonts = fontNames
  .map(font => {
    const bytes = readFileSync(`node_modules/@fontsource-variable/${font}/files/${font}-latin-wght-normal.woff2`);
    return `@font-face{font-family:${font};src:url(data:font/woff2;base64,${bytes.toString('base64')}) format("woff2");font-weight:100 900;font-display:swap}`;
  })
  .join('');
const licenses = [
  'preact',
  'lucide-preact',
  'beautiful-mermaid',
  'prismjs',
  'diff',
  ...fontNames.map(font => '@fontsource-variable/' + font),
]
  .map(name => name + '\n' + read('node_modules/' + name + '/LICENSE'))
  .join('\n\n')
  .replaceAll('--', '–');
const favicon = 'data:image/svg+xml,' + encodeURIComponent(read('assets/icon.svg'));
mkdirSync('dist', { recursive: true });
for (const embedded of [false, true]) {
  const name = embedded ? 'dist/thread.html' : 'dist/vibediff.html';
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:">
<title>VibeDiff · Thumbnail review</title><link rel="icon" href="${favicon}">
<style>${fonts}${css}
#vibediff{--frame:${embedded ? '880px' : '100dvh'}}</style></head>
<body><div id="vibediff" class="${embedded ? 'embedded' : 'standalone'}"></div>
<script>${script}</script><!--\n${licenses}\n--></body></html>`;
  writeFileSync(name, html);
  console.log(name, Math.round(Buffer.byteLength(html) / 1024) + ' KiB');
}
console.log(files.length + ' complete file patches, 2 Mermaid diagrams, 2 measured render orders');

// The release runs directly from its archive, including in a bare SSH login.
const define = { __VERSION__: JSON.stringify(JSON.parse(read('package.json')).version) };
const cli = await build({
  entryPoints: ['src/engine/cli.ts'],
  outfile: 'dist/cli.mjs',
  bundle: true,
  metafile: true,
  minify: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // Bundled CommonJS dependencies use require for Node built-ins.
  banner: {
    js: "#!/usr/bin/env node\nimport { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  define,
});
chmodSync('dist/cli.mjs', 0o755);
copyFileSync('scripts/install-local.mjs', 'dist/install.mjs');

// The production reader shares the Story styles and interactive patch with
// the design study. Neither entry point imports the study or its sample data.
const reader = await build({
  entryPoints: ['src/reader/browser.ts', 'src/reader/app.ts', 'src/reader/story.css'],
  bundle: true,
  metafile: true,
  write: false,
  outdir: 'dist',
  minify: true,
  target: 'es2022',
  legalComments: 'inline',
  define,
});

const bundled = new Set([...fontNames.map(font => 'node_modules/@fontsource-variable/' + font)]);
for (const result of [cli, reader]) {
  for (const input of Object.keys(result.metafile.inputs)) {
    const directory = input.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
    if (directory) bundled.add(directory);
  }
}
const notices = [...bundled].sort().map(directory => {
  const { name, version } = JSON.parse(read(directory + '/package.json'));
  const license = readdirSync(directory).find(file => /^licen[sc]e(?:\.(?:md|txt))?$/i.test(file));
  if (!license) throw new Error('Missing license for ' + name);
  return (
    name +
    '@' +
    version +
    ' · https://www.npmjs.com/package/' +
    name +
    '/v/' +
    version +
    '\n\n' +
    read(directory + '/' + license)
  );
});
writeFileSync('dist/THIRD_PARTY_NOTICES.txt', notices.join('\n\n'));
const asset = name => reader.outputFiles.find(f => f.path.endsWith('/' + name)).text;
const appLicenses = ['@modelcontextprotocol/sdk', '@modelcontextprotocol/ext-apps', 'zod']
  .map(name => name + '\n' + read('node_modules/' + name + '/LICENSE'))
  .join('\n\n')
  .replaceAll('--', '–');
for (const app of [false, true]) {
  const name = app ? 'dist/app.html' : 'dist/story.html';
  const code = asset(app ? 'app.js' : 'browser.js').replace(/<\/script/gi, '<\\/script');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src ${app ? "'none'" : '<!--CONNECT-->'}">
<title>VibeDiff · Story</title><link rel="icon" href="${favicon}">
<style>${fonts}${asset('story.css')}#vibediff{--frame:${app ? '100dvh' : '<!--HEIGHT-->'}}</style></head>
<body><div id="vibediff" class="${app ? 'native' : '<!--LAYOUT-->'}"></div>
${app ? '' : '<script type="application/json" id="boot"><!--BOOT--></script>'}
<script>${code}</script><!--\n${licenses}\n${app ? appLicenses : ''}\n--></body></html>`;
  if (app && Buffer.byteLength(html) > 5 * 1024 * 1024)
    throw new Error('Story exceeds the native app resource limit.');
  writeFileSync(name, html);
  console.log(name, Math.round(Buffer.byteLength(html) / 1024) + ' KiB');
}
