import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { version } from '../../package.json';
import instructions from '../../skills/vibediff/SKILL.md' with { type: 'text' };
import agent from '../../skills/vibediff/agents/openai.yaml' with { type: 'text' };
import { engineStatus } from './engines.ts';

const repo = 'kimpers/vibediff';
const home = realpathSync(homedir());
const prefix = join(home, '.local/share/vibediff');
const app = join(prefix, 'app');
const bin = join(home, '.local/bin/vibediff');
const skill = join(home, '.agents/skills/vibediff');
const mcp = { command: bin, args: ['mcp'] };
const links = new Map([
  [bin, join(app, 'vibediff')],
  [skill, join(app, 'skill')],
]);
const info = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const read = (path: string) => readFileSync(path, 'utf8');
const legacy = join(prefix, 'node_modules/vibediff');

function installed(directory: string): string | undefined {
  const path = join(directory, 'package.json');
  if (!info(path)?.isFile()) return;
  const data = JSON.parse(read(path));
  if (data.name === 'vibediff' && typeof data.version === 'string') return data.version;
}

// Resolve relative links from their physical parent. The user's agents
// directory may itself be a symlink, on another filesystem.
function linkStatus(path: string, target: string) {
  const entry = info(path);
  if (!entry) return 'missing';
  if (entry.isSymbolicLink()) {
    const existing = resolve(realpathSync(dirname(path)), readlinkSync(path));
    if (existing === target) return 'ready';
    if (path === bin && existing === join(prefix, 'vibediff') && installed(legacy)) return 'legacy';
    for (const dir of [legacy, join(home, '.local/lib/node_modules/vibediff')]) {
      const old = join(dir, path === bin ? 'dist/cli.mjs' : 'skills/vibediff');
      if (existing === old && installed(dir)) return 'legacy';
    }
  }
  throw new Error('Refusing to replace an unrelated installation at ' + path);
}

function replaceLink(path: string, value: string) {
  const tmp = path + '.' + process.pid;
  symlinkSync(value, tmp);
  try {
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function validate(path: string, expected: string) {
  const actual = execFileSync(path, ['--version'], { encoding: 'utf8', stdio: 'pipe', timeout: 15000 });
  if (actual.trim() !== expected) throw new Error('Unexpected CLI version.');
}

function healthy(expected: string) {
  try {
    for (const [path, target] of links) if (linkStatus(path, target) !== 'ready') return false;
    validate(bin, expected);
    return (
      read(join(skill, 'SKILL.md')) === instructions && read(join(skill, 'agents/openai.yaml')) === agent
    );
  } catch {
    return false;
  }
}

// A release carries the reader and skill in its executable. Stage and
// validate both before touching either entry point used by a running T3.
function install(digest?: string) {
  if (!Bun.isStandaloneExecutable) throw new Error('Install from a release or run bun run install:local.');
  if (digest && !/^sha256:[a-f0-9]{64}$/.test(digest)) throw new Error('Invalid release digest.');
  for (const [path, target] of links) linkStatus(path, target);
  const existing = info(app);
  if (existing && (!existing.isDirectory() || !installed(app)))
    throw new Error('Refusing to replace an unrelated package at ' + app);
  mkdirSync(prefix, { recursive: true });
  const staging = mkdtempSync(join(prefix, '.install-'));
  const next = join(staging, 'app');
  const backup = join(staging, 'previous');
  try {
    mkdirSync(join(next, 'skill/agents'), { recursive: true });
    writeFileSync(join(next, 'skill/SKILL.md'), instructions);
    writeFileSync(join(next, 'skill/agents/openai.yaml'), agent);
    writeFileSync(join(next, 'package.json'), JSON.stringify({ name: 'vibediff', version }));
    if (digest) writeFileSync(join(next, '.digest'), digest);
    const exe = join(next, 'vibediff');
    copyFileSync(process.execPath, exe);
    const notices = 'THIRD_PARTY_NOTICES.txt';
    copyFileSync(join(dirname(process.execPath), notices), join(next, notices));
    validate(exe, version);

    const changed: { path: string; before?: string }[] = [];
    if (existing) renameSync(app, backup);
    try {
      renameSync(next, app);
      for (const [path, target] of links) {
        const current = linkStatus(path, target);
        if (current === 'ready') continue;
        mkdirSync(dirname(path), { recursive: true });
        const value = relative(realpathSync(dirname(path)), target);
        const before = current === 'legacy' ? readlinkSync(path) : undefined;
        if (before) replaceLink(path, value);
        else symlinkSync(value, path);
        changed.push({ path, before });
      }
    } catch (error) {
      for (const { path, before } of changed.reverse()) {
        if (before) replaceLink(path, before);
        else rmSync(path);
      }
      if (!info(next)) renameSync(app, next);
      if (info(backup)) renameSync(backup, app);
      throw error;
    }
    if (existing) rmSync(backup, { recursive: true });
  } finally {
    // Preserve the previous version only if rollback itself failed.
    if (!info(backup)) rmSync(staging, { recursive: true, force: true });
  }
}

async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok)
    throw new Error('Could not download the VibeDiff release (HTTP ' + response.status + ').');
  return response;
}

async function latest() {
  const response = await download('https://api.github.com/repos/' + repo + '/releases/latest');
  const data = (await response.json()) as { tag_name: string; assets: { name: string; digest: string }[] };
  const next = /^v(\d+\.\d+\.\d+)$/.exec(data.tag_name)?.[1];
  const name = 'vibediff-' + process.platform + '-' + process.arch + '.tar.gz';
  const digest = data.assets?.find(a => a.name === name)?.digest;
  if (!next || !digest || !/^sha256:[a-f0-9]{64}$/.test(digest))
    throw new Error('Missing ' + name + ' or SHA-256 digest in the latest release.');
  return { next, digest, url: 'https://github.com/' + repo + '/releases/download/v' + next + '/' + name };
}

// Use the staged executable's installer so upgrades also refresh its skill.
// No reviewed repository supplies the URL, target, or command.
async function upgrade(release: Awaited<ReturnType<typeof latest>>, json: boolean) {
  const data = await (await download(release.url)).arrayBuffer();
  const digest = 'sha256:' + new Bun.CryptoHasher('sha256').update(data).digest('hex');
  if (digest !== release.digest)
    throw new Error('VibeDiff package checksum mismatch. Nothing was installed.');
  mkdirSync(prefix, { recursive: true });
  const tmp = mkdtempSync(join(prefix, '.update-'));
  try {
    await new Bun.Archive(data).extract(tmp);
    const binary = join(tmp, 'vibediff');
    validate(binary, release.next);
    execFileSync(binary, ['install', '--digest', digest, ...(json ? ['--json'] : [])], { stdio: 'inherit' });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export async function installation(
  command: 'install' | 'doctor' | 'update',
  { json = false, check, digest }: { json?: boolean; check?: boolean; digest?: string }
) {
  const current = installed(app);
  const previous = current ?? installed(legacy);
  async function report(status: string, release: string, extra = {}) {
    const path = Bun.which('vibediff');
    const onPath = !!path && realpathSync(path) === links.get(bin);
    let tools;
    if (!check) {
      const setup = command === 'install' || status === 'Up to date';
      tools = await engineStatus(setup).catch(() => engineStatus());
    }
    if (json)
      return console.log(
        JSON.stringify({ status, version: release, ...extra, bin, skill, onPath, mcp, engines: tools })
      );
    console.log('VibeDiff ' + release + ' · ' + status);
    if (!tools) return;
    console.log('sem ' + tools.sem + ' · diffr ' + tools.diffr);
    if (Object.values(tools).includes('Unavailable'))
      console.log('Git review is available. Retry optional tools with `vibediff engines --install`.');
    if (!onPath) console.log('Add this to your shell profile\n  export PATH="$HOME/.local/bin:$PATH"');
    if (command !== 'update') console.log('Send `$vibediff setup` in T3 to enable inline reviews.');
    if (!previous) console.log('Run `vibediff update` for future releases.');
  }
  if (command === 'doctor') {
    if (!current || !healthy(current)) throw new Error('Incomplete installation. Run the installer again.');
    return report('Ready', current);
  }
  if (command === 'install') {
    install(digest);
    return report(previous ? 'Updated' : 'Installed', version, { previous });
  }
  const release = await latest();
  if (previous && Bun.semver.order(previous, release.next) > 0)
    return report('Newer than latest release', previous, { latest: release.next });
  const stamp = join(app, '.digest');
  if (current === release.next && info(stamp)?.isFile() && read(stamp) === release.digest && healthy(current))
    return report('Up to date', current);
  if (check) return report('Update available', release.next, { installed: previous });
  await upgrade(release, json);
}
