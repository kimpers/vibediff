// This same dependency-free program runs from the release download on stdin,
// from a source checkout, and from the already-installed CLI.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';

const repo = 'kimpers/vibediff';
const home = realpathSync(homedir());
const prefix = join(home, '.local', 'share', 'vibediff');
const pkg = join(prefix, 'node_modules', 'vibediff');
const cli = join(pkg, 'dist', 'cli.mjs');
const launcher = join(prefix, 'vibediff');
const bin = join(home, '.local', 'bin', 'vibediff');
const skill = join(home, '.agents', 'skills', 'vibediff');
const links = [
  [bin, launcher],
  [skill, join(pkg, 'skills', 'vibediff')],
];
const mcp = { command: bin, args: ['mcp'] };
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const info = path => lstatSync(path, { throwIfNoEntry: false });
const manifest = directory => {
  const path = join(directory, 'package.json');
  return existsSync(path) ? json(path) : undefined;
};

function linkStatus(path, target) {
  const entry = info(path);
  if (!entry) return 'missing';
  if (entry.isSymbolicLink()) {
    const existing = resolve(realpathSync(dirname(path)), readlinkSync(path));
    if (existing === target) return 'ready';
    if (target === launcher && existing === cli) return 'legacy';
    // Previous releases also documented npm install --global --prefix ~/.local.
    const previous = join(home, '.local/lib/node_modules/vibediff');
    const linked = join(previous, target === launcher ? 'dist/cli.mjs' : 'skills/vibediff');
    if (existing === linked && manifest(previous)?.name === 'vibediff') return 'legacy';
  }
  throw new Error('Refusing to replace an unrelated installation at ' + path);
}

function validate(directory, expected) {
  const manifest = json(join(directory, 'package.json'));
  if (manifest.name !== 'vibediff' || manifest.version !== expected)
    throw new Error('Unexpected package or version.');
  for (const file of [
    'dist/story.html',
    'dist/app.html',
    'scripts/install-local.mjs',
    'skills/vibediff/SKILL.md',
  ]) {
    if (!info(join(directory, file))?.isFile()) throw new Error('Missing ' + file);
  }
  const version = execFileSync(process.execPath, [join(directory, 'dist/cli.mjs'), '--version'], {
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 15000,
  }).trim();
  if (version !== expected) throw new Error('Unexpected CLI version.');
}

function healthy(version) {
  try {
    validate(pkg, version);
    return (
      links.every(pair => linkStatus(...pair) === 'ready') &&
      execFileSync(bin, ['--version'], { encoding: 'utf8', stdio: 'pipe', timeout: 15000 }).trim() === version
    );
  } catch {
    return false;
  }
}

// Keep release downloads out of review capture. A missing engine never
// prevents reviewing a patch, even on an offline or unsupported harness.
function analysisTools(install) {
  const inspect = args =>
    JSON.parse(
      execFileSync(process.execPath, [cli, 'engines', ...args, '--json'], {
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 120_000,
      })
    );
  try {
    return inspect(install ? ['--install'] : []);
  } catch {
    try {
      return inspect([]);
    } catch {
      return undefined;
    }
  }
}

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error('Could not download the VibeDiff release (HTTP ' + response.status + ').');
  return response;
}

async function latest() {
  const data = await (await download('https://api.github.com/repos/' + repo + '/releases/latest')).json();
  const version = /^v(\d+\.\d+\.\d+)$/.exec(data.tag_name)?.[1];
  const name = 'vibediff-' + version + '.tgz';
  const asset = data.assets?.find(a => a.name === name);
  if (!version || !/^sha256:[a-f0-9]{64}$/.test(asset?.digest))
    throw new Error('Missing VibeDiff package or SHA-256 digest in the latest release.');
  return {
    version,
    digest: asset.digest,
    url: 'https://github.com/' + repo + '/releases/download/v' + version + '/' + name,
  };
}

function install(bytes, version, digest) {
  for (const pair of links) linkStatus(...pair);
  if (info(pkg) && (!info(pkg).isDirectory() || manifest(pkg)?.name !== 'vibediff'))
    throw new Error('Refusing to replace an unrelated package at ' + pkg);
  mkdirSync(dirname(pkg), { recursive: true });
  const staging = mkdtempSync(join(prefix, '.install-'));
  const next = join(staging, 'package');
  const backup = join(staging, 'previous');
  try {
    execFileSync('tar', ['-xf', '-', '-C', staging], { input: gunzipSync(bytes), stdio: 'pipe' });
    validate(next, version);
    writeFileSync(join(next, '.digest'), digest);

    // Pin Node for non-interactive SSH logins, including paths with spaces.
    const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
    const script = '#!/bin/sh\nexec ' + quote(process.execPath) + ' ' + quote(cli) + ' "$@"\n';
    const pending = join(staging, 'launcher');
    writeFileSync(pending, script, { mode: 0o755 });
    const priorLauncher = join(staging, 'previous-launcher');
    if (info(launcher)) linkSync(launcher, priorLauncher);
    const changed = [];
    // No download, extraction or validation while the old package is displaced.
    if (info(pkg)) renameSync(pkg, backup);
    try {
      renameSync(next, pkg);
      renameSync(pending, launcher);
      for (const [path, target] of links) {
        const current = linkStatus(path, target);
        if (current === 'ready') continue;
        mkdirSync(dirname(path), { recursive: true });
        const parent = realpathSync(dirname(path));
        const link = relative(parent, target);
        const before = current === 'legacy' ? readlinkSync(path) : undefined;
        if (before) {
          // The skills directory can be on a different filesystem from the package.
          const replacement = join(parent, '.vibediff-' + process.pid);
          symlinkSync(link, replacement);
          try {
            renameSync(replacement, path);
          } catch (error) {
            rmSync(replacement);
            throw error;
          }
        } else symlinkSync(link, path);
        changed.push({ path, before });
      }
    } catch (error) {
      for (const { path, before } of changed.reverse()) {
        rmSync(path);
        if (before) symlinkSync(before, path);
      }
      if (!info(pending)) {
        if (info(priorLauncher)) renameSync(priorLauncher, launcher);
        else rmSync(launcher);
      }
      if (!info(next)) renameSync(pkg, next);
      if (info(backup)) renameSync(backup, pkg);
      throw error;
    }
  } finally {
    if (!info(backup) || info(pkg)) rmSync(staging, { recursive: true, force: true });
  }
}

async function main() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 18)) throw new Error('Use Node.js 22.18 or newer.');
  const bool = { type: 'boolean' };
  const { values } = parseArgs({
    options: { local: bool, doctor: bool, check: bool, json: bool },
  });
  const installed = manifest(pkg)?.version;
  const report = (status, version, extra = {}) => {
    const command = (process.env.PATH ?? '')
      .split(':')
      .filter(Boolean)
      .map(dir => join(dir, 'vibediff'))
      .find(path => statSync(path, { throwIfNoEntry: false })?.isFile());
    const onPath = !!command && realpathSync(command) === launcher;
    const engines = values.check
      ? undefined
      : analysisTools(!values.doctor && status !== 'Newer than latest release');
    if (values.json)
      return console.log(JSON.stringify({ status, version, ...extra, bin, skill, onPath, mcp, engines }));
    console.log('VibeDiff ' + version + ' · ' + status);
    if (values.check) return;
    if (engines) {
      console.log('sem ' + engines.sem + ' · diffr ' + engines.diffr);
      if (Object.values(engines).includes('Unavailable'))
        console.log('Git review is available. Retry optional tools with `vibediff engines --install`.');
    }
    if (!onPath) console.log('Add this to your shell profile\n  export PATH="$HOME/.local/bin:$PATH"');
    if (values.doctor || status === 'Installed' || status === 'Updated')
      console.log('Send `$vibediff setup` in T3 to enable inline reviews.');
    if (status === 'Installed') console.log('Run `vibediff update` for future releases.');
  };
  if (values.doctor) {
    if (!installed || !healthy(installed)) throw new Error('Incomplete installation. Run the installer again.');
    return report('Ready', installed);
  }

  const release = values.local ? undefined : await latest();
  const version = release?.version ?? json(new URL('../package.json', import.meta.url)).version;
  if (release && installed && installed.localeCompare(version, 'en', { numeric: true }) > 0)
    return report('Newer than latest release', installed, { latest: version });
  if (
    release &&
    installed === version &&
    existsSync(join(pkg, '.digest')) &&
    readFileSync(join(pkg, '.digest'), 'utf8') === release.digest &&
    healthy(version)
  )
    return report('Up to date', version);
  if (values.check) return report('Update available', version, { installed });

  const bytes = release
    ? Buffer.from(await (await download(release.url)).arrayBuffer())
    : readFileSync('dist/vibediff-' + version + '.tgz');
  const digest = 'sha256:' + createHash('sha256').update(bytes).digest('hex');
  if (release && release.digest !== digest)
    throw new Error('VibeDiff package checksum mismatch. Nothing was installed.');
  install(bytes, version, digest);
  report(installed && release ? 'Updated' : 'Installed', version, { previous: installed });
}

main().catch(error => {
  console.error('VibeDiff · ' + error.message);
  process.exitCode = 1;
});
