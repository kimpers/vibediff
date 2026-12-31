import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, writeFileSync, mkdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import ssh2 from 'ssh2';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { overSsh } from '../src/engine/t3app.ts';
import { cli, harness } from './harness.ts';

test('a late close from a failed SSH handshake leaves the replacement connection intact', async t => {
  const closing = Promise.withResolvers();
  const release = Promise.withResolvers();
  let attempts = 0;
  t.mock.method(Client.prototype, 'connect', async () => {
    if (++attempts === 1) throw new Error('Lost transport');
  });
  t.mock.method(Client.prototype, 'close', async function () {
    closing.resolve();
    await release.promise;
    this.onclose?.();
  });
  t.mock.method(Client.prototype, 'callTool', async () => ({ structuredContent: { messages: [] } }));
  const remote = await overSsh('test-harness', 'a'.repeat(32), 'test');
  const failed = assert.rejects(remote.reader.data(), /Cannot reach VibeDiff/);
  await closing.promise;
  await remote.reader.state();
  release.resolve();
  await failed;
  await remote.reader.state();
  await remote.close();
  assert.equal(attempts, 2);
});

test(
  'OpenSSH connects a local browser to a remote Story with no remote HTTP listener',
  { timeout: 60000 },
  async t => {
    // A disposable SSH endpoint accepts one key and one fixed command. Client
    // and harness have different homes, threads, logs and review directories.
    const local = harness(),
      remote = harness();
    const host = ssh2.utils.generateKeyPairSync('ed25519');
    const key = ssh2.utils.generateKeyPairSync('ed25519');
    const user = ssh2.utils.parseKey(key.public);
    const { session } = remote.finish(true);
    const remoteBin = join(remote.cwd, '.local/bin');
    mkdirSync(remoteBin, { recursive: true });
    symlinkSync(cli, join(remoteBin, 'vibediff'));
    delete remote.env.T3CODE_THREAD_ID; // A non-interactive SSH login has no invoking agent.
    local.env.T3CODE_THREAD_ID = 'different';
    const sessions = [];
    const server = new ssh2.Server({ hostKeys: [host.private] }, connection => {
      connection.on('authentication', auth => {
        if (
          auth.method === 'publickey' &&
          auth.key.data.equals(user.getPublicSSH()) &&
          (!auth.signature || user.verify(auth.blob, auth.signature, auth.hashAlgo) === true)
        )
          auth.accept();
        else auth.reject();
      });
      connection.on('ready', () =>
        connection.on('session', accept => {
          accept().on('exec', (ok, reject, { command }) => {
            if (command !== `sh -c 'export PATH="$HOME/.local/bin:$PATH"; exec vibediff mcp'`) return reject();
            sessions.push(connection);
            const stream = ok();
            const child = spawn('/bin/sh', ['-c', command], { cwd: remote.cwd, env: remote.env });
            stream.pipe(child.stdin);
            child.stdout.pipe(stream, { end: false });
            child.stderr.pipe(stream.stderr, { end: false });
            stream.on('close', () => child.kill());
            child.on('exit', code => {
              stream.exit(code ?? 1);
              stream.end();
            });
          });
        })
      );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    let listener;
    try {
      const port = server.address().port;
      const path = name => join(local.cwd, name);
      const ssh = execFileSync('which', ['ssh'], { encoding: 'utf8' }).trim();
      writeFileSync(path('ssh'), '#!/bin/sh\nexec "' + ssh + '" -F "' + path('config') + '" "$@"\n', {
        mode: 0o700,
      });
      writeFileSync(path('key'), key.private + '\n', { mode: 0o600 });
      writeFileSync(path('known_hosts'), '[127.0.0.1]:' + port + ' ' + host.public + '\n');
      writeFileSync(
        path('config'),
        [
          'Host test-harness',
          'HostName 127.0.0.1',
          'Port ' + port,
          'IdentityAgent none',
          'IdentitiesOnly yes',
          'IdentityFile "' + path('key') + '"',
          'StrictHostKeyChecking yes',
          'UserKnownHostsFile "' + path('known_hosts') + '"',
        ].join('\n') + '\n'
      );
      listener = await local.serve(session, '--ssh', 'test-harness');
      const { url } = listener;
      const json = async (route, body, status = 200) => {
        const res = await fetch(
          url + route,
          body
            ? {
                method: 'POST',
                headers: {
                  origin: new URL(url).origin,
                  'content-type': 'application/json',
                },
                body: JSON.stringify(body),
              }
            : {}
        );
        assert.equal(res.status, status);
        return res.json();
      };
      const data = await json('data');
      assert.equal(data.thread, 'Gallery task');
      assert.equal(data.report.files[0].path, 'src/page.ts');
      const invalid = await json(
        'comment',
        {
          id: 'b'.repeat(32),
          range: { file: 'f2', start: 999, end: 999 },
          question: 'Where is the selection?',
        },
        400
      );
      assert.match(invalid.error, /outside the captured patch/);
      await json('progress', { viewed: ['f2'], flagged: [], resolved: [] });
      await json('comment', {
        id: 'a'.repeat(32),
        range: { file: 'f2', start: 9, end: 9 },
        question: 'What if there are four?',
      });
      await t.waitFor(
        async () => {
          const result = await json('state');
          assert.deepEqual(result.progress.viewed, ['f2']);
          assert.match(result.messages[0].answer ?? '', /third item/);
        },
        { timeout: 5000 }
      );
      // Losing the SSH session must not strand the tab or replay its last write.
      assert.equal(sessions.length, 1);
      const disconnected = once(sessions[0], 'close');
      sessions[0].end();
      await disconnected;
      await t.waitFor(
        async () => {
          const { messages } = await json('state');
          assert.equal(sessions.length, 2);
          assert.equal(messages.length, 1);
          assert.match(messages[0].answer, /third item/);
        },
        { timeout: 10000 }
      );
      assert.deepEqual(
        remote
          .events()
          .filter(e => e.args[1] === 'send')
          .map(e => e.args[2]),
        ['origin']
      );
      const comments = ['f1', 'f2'].map(file => ({
        range: { file, start: 1, end: 1 },
        kind: 'Question',
        question: 'Explain this decision.',
      }));
      const sent = await json('batch', { id: 'c'.repeat(32), comments });
      await t.waitFor(
        async () => {
          const { messages } = await json('state');
          assert.match(messages.find(m => m.id === sent[0].id).answer ?? '', /src\/gallery.ts/);
          assert.match(messages.find(m => m.id === sent[1].id).answer ?? '', /src\/page.ts/);
        },
        { timeout: 5000 }
      );
      assert.equal(remote.events().filter(e => e.args[1] === 'send').length, 2);
      assert.equal(existsSync(local.env.XDG_STATE_HOME), false);
      assert.equal(local.events().length, 0);
    } finally {
      await listener?.close();
      server.close();
      local.dispose();
      remote.dispose();
    }
  }
);
