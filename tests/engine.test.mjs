import assert from 'node:assert/strict';
import { test } from 'node:test';
import { copyFileSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { validateReview } from '../src/engine/review.ts';
import { capture } from '../src/engine/snapshot.ts';
import { example, harness, source } from './harness.ts';

test('an explanation cannot quietly omit a file or test, cite another revision, or invent evidence', async () => {
  const snapshot = await capture({ cwd: process.cwd(), patch: source });
  const review = JSON.parse(readFileSync(example, 'utf8'));
  const invalid = [
    [r => r.changes.pop(), /Missing file coverage/],
    [r => (r.changes[0].rationale = ''), /rationale/],
    [r => (r.changes[0].kind = 'Glue'), /Critical explanation/],
    [r => (r.snapshot = 'stale'), /another snapshot/],
    [r => r.tests.pop(), /Missing test/],
    [r => (r.tests[0].name = 'renders all items'), /does not match/],
    [r => (r.findings[0].line = 300), /outside the diff/],
    [r => (r.architecture[0].from = 'f172'), /missing module/],
  ];
  for (const [edit, expected] of invalid) {
    const copy = structuredClone(review);
    edit(copy);
    assert.throws(() => validateReview(snapshot, copy), expected);
  }
});

test('gh reads pin both sides and refuse changed or incomplete PRs', t => {
  const h = harness();
  t.after(h.dispose);
  const pull = () => h.run('prepare', '--pr', 'https://github.com/team/gallery/pull/29/files');
  const { request } = pull();
  const diff = JSON.parse(readFileSync(request, 'utf8').split('\n\n').at(-1));
  assert.equal(diff.title, 'Bound the read');
  assert.equal(diff.head, 'a'.repeat(40));
  assert.equal(diff.files.length, 4);
  assert.deepEqual(
    h.events().map(call => call.args.at(-1)),
    Array(3).fill('repos/team/gallery/pulls/29')
  );
  h.behavior('drift');
  assert.throws(pull, /changed during capture/);
  h.behavior('short');
  assert.throws(pull, /incomplete diff/);
});

test('a PR assertion finds its wrapped Playwright test in the pinned head of a fork', t => {
  const h = harness();
  t.after(h.dispose);
  h.behavior('assertion');
  h.env.PATCH = join(h.cwd, 'body.diff');
  writeFileSync(
    h.env.PATCH,
    '--- a/view.spec.ts\n+++ b/view.spec.ts\n@@ -4 +4 @@\n-  expect(n).toBe(2);\n+  expect(n).toBe(3);\n'
  );
  writeFileSync(
    join(h.cwd, 'head'),
    "test('it_renders_all_items', async ({\n  page,\n}) => {\n  expect(n).toBe(3);\n});\n"
  );
  const { analysis, warnings } = h.run('prepare', '--pr', 'team/gallery#29');
  assert.equal(h.events().at(-1).args.at(-1), 'repos/fork/gallery/contents/view.spec.ts?ref=' + 'a'.repeat(40));
  assert.deepEqual(warnings, []);
  assert.deepEqual(JSON.parse(readFileSync(analysis, 'utf8')).tests, [
    { file: 'f1', name: 'it_renders_all_items', side: 'new', line: 1, motivation: '' },
  ]);
});

test('the CLI contacts only the selected generator, protects portable output and rejects a self-wait', t => {
  const h = harness();
  t.after(h.dispose);
  const run = (...args) => h.run('--patch', source, ...args);
  const plain = run();
  assert.equal(plain.tests, 3);
  assert.equal(plain.generator, 'Source inventory');
  assert.deepEqual(h.events(), []);
  const { file, generator, findings } = run('--model', 'fixture');
  assert.equal(generator, 'Codex · fixture');
  assert.equal(findings, 1);
  const [event] = h.events();
  assert.equal(event.name, 'codex');
  assert.equal(event.schema.additionalProperties, false);
  assert.doesNotMatch(JSON.stringify(event.schema), /minLength|exclusiveMinimum|maximum/);
  assert.ok(event.input.includes('it_renders_all_items'));
  assert.ok(!event.args.join(' ').includes('it_renders_all_items'));
  assert.equal(existsSync(event.args[event.args.indexOf('--output-schema') + 1]), false);
  assert.throws(() => run('--review-thread', 'origin'), /without waiting on yourself/);
  const reviewer = 'thread:delegated-task:command%3Amcp%3Arequest%3Adelegate-task%3Akey';
  const selected = run('--connect', '--no-serve', '--review-thread', reviewer);
  const sent = h.events().filter(e => e.args[1] === 'send');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].args[2], reviewer);
  assert.equal(selected.findings, 1);
  const embedded = h.run('export', selected.session, '--embedded');
  assert.match(readFileSync(embedded.file, 'utf8'), /id="vibediff" class="embedded"/);
  for (const copy of [selected.file, embedded.file]) {
    assert.doesNotMatch(readFileSync(copy, 'utf8'), new RegExp(selected.session + '|Gallery task|Review only'));
  }
  h.env.T3CODE_THREAD_ID = reviewer;
  assert.throws(() => h.run('export', selected.session), /belongs to another T3 thread/);
  const path = join(h.cwd, 'do-not-overwrite.html');
  writeFileSync(path, 'private');
  assert.throws(() => run('--out', path), /EEXIST/);
  assert.equal(readFileSync(path, 'utf8'), 'private');
  assert.ok(existsSync(file));
});

test('a rejected model review can be fixed and finished without another model turn', t => {
  const h = harness();
  t.after(h.dispose);
  h.behavior('incomplete');
  const generate = () => h.run('--patch', source, '--model', 'fixture');
  let session;
  assert.throws(generate, error => {
    const message = error.stderr.toString();
    assert.match(message, /Missing test motivation/);
    session = message.match(/vibediff finish ([0-9a-f]{32})/)?.[1];
    return !!session;
  });
  const draft = join(h.env.XDG_STATE_HOME, 'vibediff', session, 'review.json');
  assert.equal(JSON.parse(readFileSync(draft, 'utf8')).tests.length, 2);
  copyFileSync(example, draft);
  assert.equal(h.run('finish', session).tests, 3);
  assert.equal(h.events().length, 1);
  h.behavior('auth');
  assert.throws(generate, error => {
    assert.match(error.stderr.toString(), /codex login/);
    assert.doesNotMatch(error.stderr.toString(), /Private provider detail/);
    return true;
  });
});

test('missing and unfinished reviews explain recovery without exposing storage paths', t => {
  const h = harness();
  t.after(h.dispose);
  const { session } = h.run('prepare', '--patch', source);
  for (const [id, expected] of [
    ['0'.repeat(32), /not found/],
    [session, /vibediff finish/],
  ]) {
    assert.throws(
      () => h.run('export', id),
      error => {
        assert.match(error.stderr.toString(), expected);
        assert.equal(error.stderr.toString().includes(h.cwd), false);
        return true;
      }
    );
  }
});

test('stopping a listener during a turn records an interruption, without re-sending on reopen', async t => {
  const h = harness();
  t.after(h.dispose);
  const { session } = h.finish(true);
  h.behavior('in-flight');
  const first = await h.serve(session);
  const question = { id: 'e'.repeat(32), range: { file: 'f2', start: 6, end: 7 }, question: 'Which page?' };
  const post = (url, input) =>
    fetch(url + 'comment', {
      method: 'POST',
      headers: { origin: new URL(url).origin, 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
  try {
    assert.equal((await post(first.url, question)).status, 200);
    await t.waitFor(() => assert.ok(h.events().some(e => e.args[1] === 'send')), { timeout: 5000 });
  } finally {
    await first.close();
  }
  const second = await h.serve(session);
  t.after(second.close);
  const previous = await (await post(second.url, question)).json();
  assert.match(previous.error ?? '', /interrupted.*Check T3/i);
  assert.equal(h.events().filter(e => e.args[1] === 'send').length, 1);
  h.behavior('');
  const reply = await post(second.url, {
    ...question,
    root: question.id,
    id: 'f'.repeat(32),
    question: 'What should I test?',
  });
  assert.equal(reply.status, 200);
  await t.waitFor(
    async () => {
      const state = await (await fetch(second.url + 'state')).json();
      assert.equal(state.messages.length, 2);
      assert.ok(state.messages[1].answer);
    },
    { timeout: 5000 }
  );
});

test('the loopback gateway accepts only same-origin, anchored, idempotent comments on the pinned thread', async t => {
  const h = harness();
  t.after(h.dispose);
  const { session } = h.finish(true);
  const { url, close } = await h.serve(session);
  t.after(close);
  const origin = new URL(url).origin;
  const question = { id: 'a'.repeat(32), range: { file: 'f2', start: 6, end: 7 }, question: 'Why this?' };
  const post = (q, from = origin) =>
    fetch(url + 'comment', {
      method: 'POST',
      headers: { origin: from, 'content-type': 'application/json' },
      body: JSON.stringify(q),
    });
  assert.equal((await fetch(origin + '/data')).status, 404);
  assert.equal((await post(question, 'https://example.invalid')).status, 403);
  assert.equal((await post({ ...question, thread: 'different' })).status, 400);
  assert.equal((await post({ ...question, range: { ...question.range, end: 410 } })).status, 400);
  assert.equal(h.events().filter(e => e.args[1] === 'send').length, 0);
  const responses = await Promise.all([post(question), post(question)]);
  assert.deepEqual(
    responses.map(r => r.status),
    [200, 200]
  );
  const messages = async () => (await (await fetch(url + 'state')).json()).messages;
  await t.waitFor(
    async () => {
      assert.ok((await messages())[0].answer);
    },
    { timeout: 5000 }
  );
  const turns = h.events().filter(e => e.args[1] === 'send');
  assert.equal(turns.length, 1);
  assert.equal(turns[0].args[2], 'origin');
  h.behavior('moved');
  await post({ ...question, id: 'b'.repeat(32) });
  await t.waitFor(
    async () => {
      assert.match((await messages())[1].error ?? '', /unavailable/);
    },
    { timeout: 5000 }
  );
  assert.equal(h.events().filter(e => e.args[1] === 'send').length, 0);
  h.behavior('pending');
  await post({ ...question, id: 'c'.repeat(32) });
  await t.waitFor(
    async () => {
      assert.match((await messages())[2].error ?? '', /needs input/);
    },
    { timeout: 5000 }
  );
  assert.equal(h.events().filter(e => e.args[1] === 'send').length, 0);
  for (const [id, failure, expected] of [
    ['d', 'waiting', /needs your input/],
    ['e', 'unreadable', /unreadable response/],
  ]) {
    h.behavior(failure);
    const key = id.repeat(32);
    await post({ ...question, id: key });
    await t.waitFor(
      async () => {
        const result = (await messages()).find(m => m.id === key);
        assert.match(result?.error ?? '', expected);
        assert.doesNotMatch(result.error, /private provider response/);
      },
      { timeout: 5000 }
    );
  }
});
