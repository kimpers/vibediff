import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  readdirSync,
  readlinkSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { setDefaultTimeout } from 'bun:test';
import { packageRelease } from '../scripts/distribution.ts';
import { cli, source } from './harness.ts';
import { version } from '../package.json';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

setDefaultTimeout(60_000);

test('a standalone install ignores checkout configuration and runs MCP with an empty login PATH', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vibediff-package-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'login');
  const target = join(dir, "user's home");
  const env = { HOME: home, PATH: '' };
  // A version check can run before a harness creates the user's home.
  assert.equal(execFileSync(cli, ['--version'], { env, encoding: 'utf8' }).trim(), version);
  mkdirSync(target);
  symlinkSync(target, home);
  writeFileSync(join(target, 'bunfig.toml'), 'preload = ["./does-not-exist.ts"]');
  writeFileSync(join(target, '.env'), 'XDG_STATE_HOME=' + join(target, 'untrusted'));
  const options = { cwd: home, env, encoding: 'utf8', stdio: 'pipe' };
  const install = () =>
    JSON.parse(
      execFileSync(cli, ['install', '--json'], {
        ...options,
        env: { ...env, VIBEDIFF_ENGINES: 'off' },
      })
    );
  assert.equal(install().status, 'Installed');
  const { mcp: config, engines } = install();
  assert.deepEqual(readdirSync(join(target, '.local/share/vibediff')), ['app']);
  assert.deepEqual(engines, { sem: 'Disabled', diffr: 'Disabled' });
  const run = (...args) => execFileSync(join(home, '.local/bin/vibediff'), args, options).trim();
  assert.equal(run('--version'), version);
  const doctor = JSON.parse(run('doctor', '--json'));
  assert.equal(doctor.status, 'Ready');
  assert.equal(doctor.onPath, false);
  assert.deepEqual(doctor.mcp, config);
  assert.match(readFileSync(join(home, '.agents/skills/vibediff/SKILL.md'), 'utf8'), /vibediff_open/);
  const { session, file } = JSON.parse(run('--patch', source, '--json'));
  assert.ok(
    file.startsWith(join(target, '.local/state') + '/') || file.startsWith(join(home, '.local/state') + '/')
  );
  const client = new Client({ name: 'package-check', version: '1' });
  try {
    await client.connect(new StdioClientTransport({ ...config, env, cwd: home }));
    const result = await client.callTool({ name: 'vibediff_open', arguments: { session } });
    assert.equal(result.structuredContent?.files, 4);
    const { contents } = await client.readResource({ uri: 'ui://vibediff/story.html' });
    assert.equal(contents[0].text, readFileSync('dist/app.html', 'utf8'));
  } finally {
    await client.close();
  }
});

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'vibediff-release-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const tools = join(home, 'tools');
  mkdirSync(tools);
  const env = { HOME: home, PATH: tools, VIBEDIFF_ENGINES: 'off' };
  const options = { env, cwd: home, encoding: 'utf8', stdio: 'pipe' };
  const bin = join(home, '.local/bin/vibediff');
  return {
    home,
    bin,
    env,
    tools,
    options,
    bootstrap: () => JSON.parse(execFileSync(cli, ['install', '--json'], options)),
    run: (...args) => execFileSync(bin, args, options).trim(),
  };
}

test('the verified release installs on stdin, checks offline assets and keeps saved Stories across updates', async t => {
  const { home, tools, env, options, run } = fixture(t);
  const platform = process.platform + '-' + process.arch;
  const name = 'vibediff-' + platform + '.tar.gz';
  await packageRelease(home, { [platform]: cli });
  const archive = join(home, name);
  const digest = 'sha256:' + createHash('sha256').update(readFileSync(archive)).digest('hex');
  // Only the declared installer tools are on PATH. Substitute the download.
  for (const cmd of [
    'mkdir',
    'uname',
    'mktemp',
    'tar',
    'gzip',
    'rm',
    'cat',
    Bun.which('sha256sum') ? 'sha256sum' : 'shasum',
  ])
    symlinkSync(Bun.which(cmd), join(tools, cmd));
  writeFileSync(
    join(tools, 'curl'),
    `#!/bin/sh
while [ "$1" != -o ]; do shift; done
[ "$3" = "https://github.com/kimpers/vibediff/releases/download/v${version}/${name}" ] || exit 2
cat "$ARCHIVE" > "$2"
`,
    { mode: 0o700 }
  );
  const bootstrap = () =>
    JSON.parse(
      execFileSync('/bin/sh', ['-s', '--', '--json'], {
        ...options,
        input: readFileSync(join(home, 'install.sh')),
      })
    );
  env.ARCHIVE = source;
  assert.throws(bootstrap, /checksum mismatch/);
  Object.assign(env, { ARCHIVE: archive, DIGEST: digest, VERSION: version });
  const installed = bootstrap();
  assert.equal(installed.status, 'Installed');
  const { session, file } = JSON.parse(run('--patch', source, '--json'));
  const saved = readFileSync(file, 'utf8');

  // Load the actual update entry point with an in-process GitHub stand-in.
  // The verified replacement executable runs outside that test environment.
  const shim = join(home, 'github.mjs');
  writeFileSync(
    shim,
    `
    const { VERSION, DIGEST, ARCHIVE, NO_DOWNLOAD } = process.env;
    const name = '${name}';
    globalThis.fetch = async url => {
      if (url === 'https://api.github.com/repos/kimpers/vibediff/releases/latest')
        return Response.json({tag_name:'v' + VERSION, assets:[{name,digest:DIGEST}]});
      if (!NO_DOWNLOAD && url === 'https://github.com/kimpers/vibediff/releases/download/v' + VERSION + '/' + name)
        return new Response(Bun.file(ARCHIVE));
      // Fail diffr first. Explicit setup waits and reports sem's checksum error
      // first, in tool order. Normal updates report the status of both tools.
      if (!NO_DOWNLOAD && url.includes('/devdotfast/whiteboard/'))
        return new Response(null, {status: 503});
      if (!NO_DOWNLOAD && url.includes('/Ataraxy-Labs/sem/')) {
        await new Promise(resolve => setImmediate(resolve));
        return new Response('corrupt engine archive');
      }
      throw new Error('Unexpected download');
    };
  `
  );
  const request = (...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        ['--preload', shim, resolve('src/engine/cli.ts'), ...args, '--json'],
        options
      )
    );
  delete env.VIBEDIFF_ENGINES;
  assert.throws(() => request('engines', '--install'), /Checksum mismatch|No pinned build/);
  assert.deepEqual(request('update').engines, { sem: 'Unavailable', diffr: 'Unavailable' });
  env.VIBEDIFF_ENGINES = 'off';
  env.NO_DOWNLOAD = '1';
  assert.equal(request('update').status, 'Up to date');
  env.VERSION = '0.1.0';
  assert.equal(request('update').status, 'Newer than latest release');
  env.VERSION = version;
  env.DIGEST = 'sha256:' + '0'.repeat(64);
  assert.equal(request('update', '--check').status, 'Update available');
  delete env.NO_DOWNLOAD;
  assert.throws(() => request('update'), /checksum mismatch/);
  env.DIGEST = digest;
  env.VERSION = '99.0.0';
  assert.throws(() => request('update'), /Unexpected CLI version/);
  assert.equal(run('--version'), version);
  env.VERSION = version;
  rmSync(installed.skill);
  assert.equal(request('update').status, 'Updated');
  assert.equal(JSON.parse(run('doctor', '--json')).status, 'Ready');
  assert.equal(readFileSync(JSON.parse(run('export', session, '--json')).file, 'utf8'), saved);
});

test('upgrading the legacy launcher repairs the skill and refuses to overwrite an unrelated command', t => {
  const { home, bin, bootstrap, run } = fixture(t);
  const pkg = join(home, '.local/share/vibediff/node_modules/vibediff');
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'vibediff', version: '0.2.0' }));
  mkdirSync(join(home, '.local/bin'), { recursive: true });
  writeFileSync(bin, 'unrelated');
  assert.throws(bootstrap, /unrelated installation/);
  assert.equal(readFileSync(bin, 'utf8'), 'unrelated');
  rmSync(bin);
  symlinkSync(join(pkg, 'dist/cli.mjs'), bin);
  const launcher = join(home, '.local/share/vibediff/app');
  mkdirSync(launcher);
  assert.throws(bootstrap);
  assert.equal(readlinkSync(bin), join(pkg, 'dist/cli.mjs'));
  assert.equal(JSON.parse(readFileSync(join(pkg, 'package.json'))).version, '0.2.0');
  rmSync(launcher, { recursive: true });
  // Failure creating the skill link after switching the CLI must restore the old launcher.
  symlinkSync(join(home, 'missing'), join(home, '.agents'));
  assert.throws(bootstrap);
  assert.equal(readlinkSync(bin), join(pkg, 'dist/cli.mjs'));
  rmSync(join(home, '.agents'));
  const installed = bootstrap();
  assert.equal(installed.previous, '0.2.0');
  assert.equal(run('--version'), version);
  assert.match(readFileSync(join(installed.skill, 'SKILL.md'), 'utf8'), /vibediff_open/);
});

test('the installer migrates both links from the documented user-level npm prefix', t => {
  const { home, bin, bootstrap, run } = fixture(t);
  const previous = join(home, '.local/lib/node_modules/vibediff');
  mkdirSync(join(previous, 'skills/vibediff'), { recursive: true });
  mkdirSync(join(home, '.local/bin'), { recursive: true });
  symlinkSync('../lib/node_modules/vibediff/dist/cli.mjs', bin);
  mkdirSync(join(home, '.agents/skills'), { recursive: true });
  symlinkSync(join(previous, 'skills/vibediff'), join(home, '.agents/skills/vibediff'));
  assert.throws(bootstrap, /unrelated installation/);
  writeFileSync(join(previous, 'package.json'), JSON.stringify({ name: 'vibediff', version: '0.2.0' }));
  bootstrap();
  assert.equal(JSON.parse(run('doctor', '--json')).status, 'Ready');
  assert.equal(JSON.parse(readFileSync(join(previous, 'package.json'))).version, '0.2.0');
});
