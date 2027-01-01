import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, readlinkSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('a packaged installation works from a symlinked home without a checkout or Node on the login PATH', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'vibediff-package-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, 'login');
  const target = join(dir, "user's home");
  mkdirSync(target);
  symlinkSync(target, home);
  const install = () =>
    execFileSync(process.execPath, ['scripts/install-local.mjs', '--local', '--json'], {
      env: { HOME: home, PATH: process.env.PATH, VIBEDIFF_ENGINES: 'off' },
      encoding: 'utf8',
      stdio: 'pipe',
    });
  assert.equal(JSON.parse(install()).status, 'Installed');
  const { mcp: config, engines } = JSON.parse(install());
  assert.deepEqual(engines, { sem: 'Disabled', diffr: 'Disabled' });
  const cli = join(home, '.local/bin/vibediff');
  const env = { HOME: home, PATH: '' };
  const run = (...args) => execFileSync(cli, args, { cwd: home, env, encoding: 'utf8' }).trim();
  assert.equal(run('--version'), JSON.parse(readFileSync('package.json', 'utf8')).version);
  const doctor = JSON.parse(run('doctor', '--json'));
  assert.equal(doctor.status, 'Ready');
  assert.equal(doctor.onPath, false);
  assert.deepEqual(doctor.mcp, config);
  assert.match(readFileSync(join(home, '.agents/skills/vibediff/SKILL.md'), 'utf8'), /vibediff_open/);
  const { session } = JSON.parse(run('--patch', resolve('sample/paging.diff'), '--json'));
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

// Exercise the shipped stdin installer and the installed updater against the
// same GitHub release. Only replace fetch. No credentials, npm or Git required.
function release(t) {
  const home = mkdtempSync(join(tmpdir(), 'vibediff-release-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { version } = JSON.parse(readFileSync('package.json'));
  const archive = resolve('dist/vibediff-' + version + '.tgz');
  const digest = 'sha256:' + createHash('sha256').update(readFileSync(archive)).digest('hex');
  const shim = join(home, 'github.mjs');
  writeFileSync(
    shim,
    `
    import {readFileSync} from 'node:fs';
    const { VERSION, DIGEST, ARCHIVE, NO_DOWNLOAD } = process.env;
    const repo = 'kimpers/vibediff';
    const name = 'vibediff-' + VERSION + '.tgz';
    globalThis.fetch = async url => {
      if (url === 'https://api.github.com/repos/' + repo + '/releases/latest')
        return Response.json({tag_name:'v' + VERSION, assets:[{name,digest:DIGEST}]});
      if (!NO_DOWNLOAD && url === 'https://github.com/' + repo + '/releases/download/v' + VERSION + '/' + name)
        return new Response(readFileSync(ARCHIVE));
      if (!NO_DOWNLOAD && (url.includes('/Ataraxy-Labs/sem/') || url.includes('/devdotfast/whiteboard/')))
        return new Response('corrupt engine archive');
      throw new Error('Unexpected download');
    };
  `
  );
  const tools = join(home, 'tools');
  mkdirSync(tools);
  symlinkSync(execFileSync('/bin/sh', ['-c', 'command -v tar'], { encoding: 'utf8' }).trim(), join(tools, 'tar'));
  const env = {
    HOME: home,
    PATH: tools,
    NODE_OPTIONS: '--import=' + pathToFileURL(shim).href,
    VERSION: version,
    DIGEST: digest,
    ARCHIVE: archive,
  };
  const options = { env, cwd: home, encoding: 'utf8', stdio: 'pipe' };
  const bin = join(home, '.local/bin/vibediff');
  const run = (...args) => execFileSync(bin, args, options).trim();
  const bootstrap = (path = '-') =>
    JSON.parse(
      execFileSync(process.execPath, [path, '--json'], {
        ...options,
        input: path === '-' ? readFileSync('dist/install.mjs') : undefined,
      })
    );
  return { home, bin, version, bootstrap, run, env };
}

test('a release installs on stdin, checks without downloading and preserves an existing Story on update', t => {
  const { version, bootstrap, run, env } = release(t);
  const installed = bootstrap();
  assert.equal(installed.status, 'Installed');
  assert.deepEqual(installed.engines, { sem: 'Unavailable', diffr: 'Unavailable' });
  assert.throws(() => run('engines', '--install'), /Checksum mismatch|No pinned build/);
  const { session, file } = JSON.parse(run('--patch', resolve('sample/paging.diff'), '--json'));
  const saved = readFileSync(file, 'utf8');
  env.NO_DOWNLOAD = '1';
  assert.equal(JSON.parse(run('update', '--json')).status, 'Up to date');
  env.VERSION = '0.1.0';
  assert.equal(JSON.parse(run('update', '--json')).status, 'Newer than latest release');
  env.VERSION = version;
  const digest = env.DIGEST;
  env.DIGEST = 'sha256:' + '0'.repeat(64);
  assert.equal(JSON.parse(run('update', '--check', '--json')).status, 'Update available');
  delete env.NO_DOWNLOAD;
  assert.throws(() => run('update'), /checksum mismatch/);
  env.DIGEST = digest;
  env.VERSION = '99.0.0';
  assert.throws(() => run('update'), /Unexpected package or version/);
  assert.equal(run('--version'), version);
  env.VERSION = version;
  rmSync(installed.skill);
  assert.equal(JSON.parse(run('update', '--json')).status, 'Updated');
  assert.equal(JSON.parse(run('doctor', '--json')).status, 'Ready');
  assert.equal(readFileSync(JSON.parse(run('export', session, '--json')).file, 'utf8'), saved);
});

test('upgrading the legacy launcher repairs the skill and refuses to overwrite an unrelated command', t => {
  const { home, bin, version, bootstrap, run } = release(t);
  const pkg = join(home, '.local/share/vibediff/node_modules/vibediff');
  mkdirSync(join(pkg, 'dist'), { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'vibediff', version: '0.2.0' }));
  mkdirSync(join(home, '.local/bin'), { recursive: true });
  writeFileSync(bin, 'unrelated');
  assert.throws(bootstrap, /unrelated installation/);
  assert.equal(readFileSync(bin, 'utf8'), 'unrelated');
  rmSync(bin);
  symlinkSync(join(pkg, 'dist/cli.mjs'), bin);
  const launcher = join(home, '.local/share/vibediff/vibediff');
  mkdirSync(launcher);
  assert.throws(bootstrap);
  assert.equal(readlinkSync(bin), join(pkg, 'dist/cli.mjs'));
  assert.equal(JSON.parse(readFileSync(join(pkg, 'package.json'))).version, '0.2.0');
  rmSync(launcher, { recursive: true });
  const installed = bootstrap(resolve('dist/install.mjs'));
  assert.equal(installed.previous, '0.2.0');
  assert.equal(run('--version'), version);
  assert.match(readFileSync(join(installed.skill, 'SKILL.md'), 'utf8'), /vibediff_open/);
});

test('the installer migrates both links from the documented user-level npm prefix', t => {
  const { home, bin, bootstrap, run } = release(t);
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
