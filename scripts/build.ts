import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { packageManager } from '../package.json';
import { packageRelease } from './distribution.ts';

const read = (path: string) => readFileSync(path, 'utf8');

const fontNames = ['inter', 'newsreader', 'jetbrains-mono'];
const fonts = fontNames
  .map(font => {
    const bytes = readFileSync(
      `node_modules/@fontsource-variable/${font}/files/${font}-latin-wght-normal.woff2`
    );
    return `@font-face{font-family:${font};src:url(data:font/woff2;base64,${bytes.toString('base64')}) format("woff2");font-weight:100 900;font-display:swap}`;
  })
  .join('');
const favicon = 'data:image/svg+xml,' + encodeURIComponent(read('assets/icon.svg'));
mkdirSync('dist', { recursive: true });

const reader = await Bun.build({
  entrypoints: ['src/reader/browser.ts', 'src/reader/app.ts', 'src/reader/story.css'],
  metafile: true,
  minify: true,
  target: 'browser',
  format: 'iife',
  legalComments: 'inline',
});

// Derive both the release notices and each standalone page from the code
// actually bundled into those outputs. The fonts are inlined separately.
function notices(...inputs: object[]) {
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
const inputs = (path: string) => reader.metafile!.outputs['./' + path].inputs;
const asset = (name: string) => reader.outputs.find(f => f.path === './' + name)!.text();
const css = await asset('story.css');
for (const app of [false, true]) {
  const name = app ? 'dist/app.html' : 'dist/story.html';
  const script = app ? 'app.js' : 'browser.js';
  const licenses = notices(inputs(script), inputs('story.css')).replaceAll('--', '–');
  const code = (await asset(script)).replace(/<\/script/gi, '<\\/script');
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src ${app ? "'none'" : '<!--CONNECT-->'}">
<title>VibeDiff · Story</title><link rel="icon" href="${favicon}">
<style>${fonts}${css}#vibediff{--frame:${app ? '100dvh' : '<!--HEIGHT-->'}}</style></head>
<body><div id="vibediff" class="${app ? 'native' : '<!--LAYOUT-->'}"></div>
${app ? '' : '<script type="application/json" id="boot"><!--BOOT--></script>'}
<script>${code}</script><!--\n${licenses}\n--></body></html>`;
  if (app && Buffer.byteLength(html) > 5 * 1024 * 1024)
    throw new Error('Story exceeds the native app resource limit.');
  writeFileSync(name, html);
  if (!process.argv.includes('--readers'))
    console.log(name, Math.round(Buffer.byteLength(html) / 1024) + ' KiB');
}

// Bun 1.5.0 re-signs the arm64 Mach-O after embedding the application.
// Its Intel build keeps the runtime's original, now stale code directory.
async function signIntelMac(path: string) {
  if (process.platform === 'darwin') {
    await Bun.$`codesign --force --sign - ${path}`;
    await Bun.$`codesign --verify ${path}`;
    return;
  }
  // Cross-build on Linux without a signing identity or separate toolchain.
  const [arch, digest] =
    process.arch === 'arm64'
      ? ['aarch64', '4af92c87ddf52f5f2d1258a3b4e56c7dcb8f1b2468df744976c5f139e031961f']
      : ['x86_64', 'dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002'];
  const name = `apple-codesign-0.29.0-${arch}-unknown-linux-musl`;
  const release = 'https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/';
  const response = await fetch(release + name + '.tar.gz', { signal: AbortSignal.timeout(90_000) });
  if (!response.ok) throw new Error('Could not fetch rcodesign for the Intel Mac build.');
  const bytes = await response.arrayBuffer();
  if (new Bun.CryptoHasher('sha256').update(bytes).digest('hex') !== digest)
    throw new Error('rcodesign checksum mismatch.');
  const file = (await new Bun.Archive(bytes).files('*/rcodesign')).get(name + '/rcodesign')!;
  const signer = path + '.rcodesign';
  writeFileSync(signer, await file.bytes(), { mode: 0o700 });
  await Bun.$`${signer} sign -C /dev/null --timestamp-url none --binary-identifier com.github.kimpers.vibediff ${path}`;
}

async function compile(outfile: string, target?: Bun.Build.CompileTarget) {
  const result = await Bun.build({
    entrypoints: ['src/engine/cli.ts'],
    target: 'bun',
    minify: true,
    metafile: true,
    // Opening a review must never load the reviewed project's configuration.
    compile: { outfile, ...(target && { target }), autoloadDotenv: false, autoloadBunfig: false },
  });
  if (target ? target.startsWith('bun-darwin-x64') : process.platform === 'darwin' && process.arch === 'x64')
    await signIntelMac(outfile);
  const runtime =
    'Bun ' + Bun.version + ' · https://github.com/oven-sh/bun/blob/bun-v' + Bun.version + '/LICENSE.md';
  const licenses = [
    runtime,
    read('licenses/bun-' + packageManager.split('@')[1] + '.md'),
    notices(result.metafile!.inputs, reader.metafile!.inputs),
  ].join('\n\n');
  writeFileSync('dist/THIRD_PARTY_NOTICES.txt', licenses);
  console.log(outfile);
}

if (process.argv.includes('--release')) {
  if (packageManager !== 'bun@' + Bun.version) throw new Error('Package releases with ' + packageManager);
  const targets = {
    'linux-x64': 'bun-linux-x64-baseline',
    'linux-arm64': 'bun-linux-arm64',
    'darwin-x64': 'bun-darwin-x64-baseline',
    'darwin-arm64': 'bun-darwin-arm64',
  } as const;
  const stage = mkdtempSync('dist/.package-');
  try {
    const binaries: Record<string, string> = {};
    for (const [platform, target] of Object.entries(targets)) {
      binaries[platform] = stage + '/vibediff-' + platform;
      await compile(binaries[platform], target);
    }
    await packageRelease('dist/release', binaries);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
} else if (!process.argv.includes('--readers')) await compile('dist/vibediff');
