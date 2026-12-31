import { execFileSync } from 'node:child_process';
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, relative } from 'node:path';

const home = realpathSync(homedir());
const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const archive = resolve(process.argv[2] ?? 'dist/vibediff-' + version + '.tgz');
const prefix = join(home, '.local', 'share', 'vibediff');
const pkg = join(prefix, 'node_modules', 'vibediff');
const cli = join(pkg, 'dist', 'cli.mjs');
const launcher = join(prefix, 'vibediff');
const links = [
  [join(home, '.local', 'bin', 'vibediff'), launcher],
  [join(home, '.agents', 'skills', 'vibediff'), join(pkg, 'skills', 'vibediff')],
];

function installed(path, target) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return false;
  if (info.isSymbolicLink()) {
    const existing = resolve(realpathSync(dirname(path)), readlinkSync(path));
    if (existing === target) return true;
    if (target === launcher && existing === cli) return 'previous';
  }
  throw new Error('Refusing to replace an unrelated installation at ' + path);
}
for (const [path, target] of links) installed(path, target);
mkdirSync(prefix, { recursive: true });
execFileSync(
  'npm',
  [
    'install',
    '--prefix',
    prefix,
    '--omit=dev',
    '--no-save',
    '--no-fund',
    '--no-audit',
    '--ignore-scripts',
    archive,
  ],
  { stdio: 'inherit' }
);
// Non-interactive SSH logins often lack the developer's Node version manager.
// Pin the executable that installed VibeDiff, including paths with spaces.
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
writeFileSync(launcher, '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' + quote(cli) + ' "$@"\n', {
  mode: 0o755,
});
for (const [path, target] of links) {
  mkdirSync(dirname(path), { recursive: true });
  const state = installed(path, target);
  if (state === 'previous') unlinkSync(path);
  if (state !== true) symlinkSync(relative(realpathSync(dirname(path)), target), path);
  console.log(path);
}
const installedVersion = execFileSync(links[0][0], ['--version'], { encoding: 'utf8' }).trim();
if (installedVersion !== version) throw new Error('Unexpected CLI version. Check the package archive.');
console.log('T3 MCP server command');
console.log(JSON.stringify({ command: process.execPath, args: [cli, 'mcp'] }));
