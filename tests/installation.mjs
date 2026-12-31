import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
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
  const cache = execFileSync('npm', ['config', 'get', 'cache'], { encoding: 'utf8' }).trim();
  const install = () =>
    execFileSync(process.execPath, ['scripts/install-local.mjs'], {
      env: { HOME: home, PATH: process.env.PATH, npm_config_cache: cache },
      encoding: 'utf8',
      stdio: 'pipe',
    });
  install();
  const config = JSON.parse(install().trim().split('\n').at(-1));
  const cli = join(home, '.local/bin/vibediff');
  const env = { HOME: home, PATH: '' };
  const run = (...args) => execFileSync(cli, args, { cwd: home, env, encoding: 'utf8' }).trim();
  assert.equal(run('--version'), JSON.parse(readFileSync('package.json', 'utf8')).version);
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
