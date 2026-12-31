import { build } from 'esbuild';
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const read = path => readFileSync(path, 'utf8');

const fontNames = ['inter', 'newsreader', 'jetbrains-mono'];
const fonts = fontNames
  .map(font => {
    const bytes = readFileSync(`node_modules/@fontsource-variable/${font}/files/${font}-latin-wght-normal.woff2`);
    return `@font-face{font-family:${font};src:url(data:font/woff2;base64,${bytes.toString('base64')}) format("woff2");font-weight:100 900;font-display:swap}`;
  })
  .join('');
const favicon = 'data:image/svg+xml,' + encodeURIComponent(read('assets/icon.svg'));
mkdirSync('dist', { recursive: true });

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

// Derive both the release notices and each standalone page from the code
// actually bundled into those outputs. The fonts are inlined separately.
function notices(...inputs) {
  const bundled = new Set(fontNames.map(font => 'node_modules/@fontsource-variable/' + font));
  for (const files of inputs) {
    for (const input of Object.keys(files)) {
      const directory = input.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0];
      if (directory) bundled.add(directory);
    }
  }
  return [...bundled]
    .sort()
    .map(directory => {
      const { name, version } = JSON.parse(read(directory + '/package.json'));
      const license = readdirSync(directory).find(file => /^licen[sc]e(?:\.(?:md|txt))?$/i.test(file));
      if (!license) throw new Error('Missing license for ' + name);
      return (
        `${name}@${version} · https://www.npmjs.com/package/${name}/v/${version}\n\n` +
        read(directory + '/' + license)
      );
    })
    .join('\n\n');
}
const inputs = path => reader.metafile.outputs['dist/' + path].inputs;
writeFileSync('dist/THIRD_PARTY_NOTICES.txt', notices(cli.metafile.inputs, reader.metafile.inputs));
const asset = name => reader.outputFiles.find(f => f.path.endsWith('/' + name)).text;
for (const app of [false, true]) {
  const name = app ? 'dist/app.html' : 'dist/story.html';
  const script = app ? 'app.js' : 'browser.js';
  const licenses = notices(inputs(script), inputs('story.css')).replaceAll('--', '–');
  const code = asset(script).replace(/<\/script/gi, '<\\/script');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src ${app ? "'none'" : '<!--CONNECT-->'}">
<title>VibeDiff · Story</title><link rel="icon" href="${favicon}">
<style>${fonts}${asset('story.css')}#vibediff{--frame:${app ? '100dvh' : '<!--HEIGHT-->'}}</style></head>
<body><div id="vibediff" class="${app ? 'native' : '<!--LAYOUT-->'}"></div>
${app ? '' : '<script type="application/json" id="boot"><!--BOOT--></script>'}
<script>${code}</script><!--\n${licenses}\n--></body></html>`;
  if (app && Buffer.byteLength(html) > 5 * 1024 * 1024)
    throw new Error('Story exceeds the native app resource limit.');
  writeFileSync(name, html);
  console.log(name, Math.round(Buffer.byteLength(html) / 1024) + ' KiB');
}
