import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { setDefaultTimeout } from 'bun:test';
import { zipSync, strToU8 } from 'fflate';
import { copyFileSync, readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { validateReview } from '../src/engine/review.ts';
import { capture } from '../src/engine/snapshot.ts';
import { cli, example, harness, source } from './harness.ts';

setDefaultTimeout(30_000);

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
    [r => (r.scenarios[0].observation = {}), /Unrecognized key/],
    [r => (r.scenarios[0].assertions[0].line = 10), /does not belong to test/],
    [r => (r.intent[0].kind = 'Requested'), /Unknown or duplicate requested goal/],
    [r => (r.intent[0].evidence[0].line = 99), /Evidence outside/],
    [r => r.scenarios.pop(), /needs a before and after/],
  ];
  for (const [edit, expected] of invalid) {
    const copy = structuredClone(review);
    edit(copy);
    assert.throws(() => validateReview(snapshot, copy), expected);
  }
});

test('an assertion following changed setup belongs to its test, up to the next declaration', async t => {
  const h = harness();
  t.after(h.dispose);
  const patch = join(h.cwd, 'setup.diff');
  writeFileSync(
    patch,
    [
      '--- a/view.test.ts',
      '+++ b/view.test.ts',
      '@@ -1,5 +1,5 @@',
      " test('loading', () => {",
      '-  const value = oldData();',
      '+  const value = newData();',
      '   expect(value).toEqual(3);',
      ' });',
      " test('other', () => expect(0).toBe(0));",
      '',
    ].join('\n')
  );
  const snapshot = await capture({ cwd: h.cwd, patch });
  const review = JSON.parse(readFileSync(example, 'utf8'));
  const assertion = { file: 'f1', side: 'new', name: 'loading', line: 3 };
  const location = { file: 'f1', side: 'new', line: 2 };
  Object.assign(review, {
    snapshot: snapshot.id,
    changes: [{ ...review.changes[2], file: 'f1' }],
    tests: [{ ...assertion, line: 1, motivation: 'Checks loading.' }],
    scenarios: [{ ...review.scenarios[0], ...location, assertions: [assertion] }],
    intent: [{ ...review.intent[0], evidence: [location], assertions: [assertion] }],
    modules: [],
    findings: [],
    architecture: [],
    trace: [],
  });
  validateReview(snapshot, review);
  assertion.line = 5;
  assert.throws(() => validateReview(snapshot, review), /does not belong to test/);
  // Reviewers can describe a literal test missed by the index. They cannot
  // turn arbitrary source into assertion evidence by naming it in the draft.
  review.tests.push({ ...assertion, name: 'other', motivation: 'Another case' });
  review.scenarios[0].assertions = [];
  review.intent[0].assertions = [];
  validateReview(snapshot, review);
  const extra = { ...location, name: 'newData' };
  review.tests.push({ ...extra, motivation: 'Supposed test' });
  review.scenarios[0].assertions = [extra];
  assert.throws(() => validateReview(snapshot, review), /does not belong to test/);
});

test('intent follows the supplied goal and only a successful pair of trusted runs can record behavior', t => {
  const h = harness();
  t.after(h.dispose);
  const review = JSON.parse(readFileSync(example, 'utf8'));
  const goal = review.intent[0].goal;
  const { analysis, request, session } = h.run('prepare', '--patch', source, '--goal', goal);
  assert.deepEqual(JSON.parse(readFileSync(request, 'utf8').split('\n\n').at(-1)).goals, [goal]);
  writeFileSync(analysis, JSON.stringify(review));
  assert.throws(() => h.run('finish', session), /Missing intent assessment/);
  review.intent[0].kind = 'Requested';
  writeFileSync(analysis, JSON.stringify(review));
  h.run('finish', session);
  const verify = (...args) => h.run('verify', session, '--scenario', '1', '--', process.execPath, ...args);
  const { file, scenario, ...executed } = verify(resolve('sample/replay-paging.mjs'));
  assert.equal(scenario, 1);
  const previous = readFileSync(file, 'utf8');
  assert.deepEqual(JSON.parse(executed.before), { items: ['bee', 'cat'], next: null });
  assert.deepEqual(JSON.parse(executed.after), { items: ['bee', 'cat'], next: 4 });
  assert.throws(
    () =>
      verify(
        '-e',
        "const data=JSON.parse(require('fs').readFileSync(0)); if(data.side==='new') process.exit(1); console.log('other');"
      ),
    /request failed/
  );
  const story = JSON.parse(readFileSync(join(analysis, '..', 'story.json'), 'utf8'));
  assert.deepEqual(story.scenarios[0].observation, executed);
  assert.equal(story.scenarios[1].observation, undefined);
  assert.equal(readFileSync(file, 'utf8'), previous);
  assert.deepEqual(h.events(), []);
});

test('two probes can execute together and both observations reach the saved and portable Story', async t => {
  const h = harness();
  t.after(h.dispose);
  const { file, session } = h.finish(false);
  const lock = join(file, '..', 'publication.lock');
  const original = readFileSync(file, 'utf8');
  const runner = [
    "const fs = require('node:fs');",
    'const { scenario, side } = JSON.parse(fs.readFileSync(0));',
    "if (side === 'new') fs.writeFileSync('ready-' + scenario, '');",
    "console.log('measurement-' + scenario + '-' + side);",
  ].join('\n');
  writeFileSync(lock, JSON.stringify({ owner: process.pid }));
  const runs = Promise.all(
    ['1', '2'].map(n =>
      promisify(execFile)(
        cli,
        ['verify', session, '--scenario', n, '--', process.execPath, '-e', runner],
        { cwd: h.cwd, env: h.env }
      )
    )
  );
  try {
    await t.waitFor(() => assert.ok(['1', '2'].every(n => existsSync(join(h.cwd, 'ready-' + n)))), {
      timeout: 10000,
    });
    assert.ok(readFileSync(file, 'utf8') === original);
  } finally {
    unlinkSync(lock);
    await runs;
  }
  const saved = JSON.parse(readFileSync(join(file, '..', 'story.json'), 'utf8'));
  const html = readFileSync(file, 'utf8');
  const portable = JSON.parse(html.match(/id="boot">(.+?)<\/script>/)[1]).report;
  assert.deepEqual(
    saved.scenarios.map(s => s.observation.after),
    ['measurement-1-new', 'measurement-2-new']
  );
  assert.deepEqual(portable.scenarios, saved.scenarios);
});

test('gh reads pin both sides and refuse changed or incomplete PRs', t => {
  const h = harness();
  t.after(h.dispose);
  const pull = () => h.run('prepare', '--no-engines', '--pr', 'https://github.com/team/gallery/pull/29/files');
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

test('a pinned PR supplies both file versions to sem and preserves the Git patch when diffr fails', t => {
  const h = harness();
  t.after(h.dispose);
  h.behavior('assertion');
  h.env.PATCH = join(h.cwd, 'change.diff');
  writeFileSync(h.env.PATCH, '--- a/read.ts\n+++ b/read.ts\n@@ -3 +3 @@\n-  return n > 2;\n+  return n >= 2;\n');
  const head = '// private context\nfunction page(n: number) {\n  return n >= 2;\n}\n';
  writeFileSync(join(h.cwd, 'head'), head);
  const tool = (name, code) => {
    const path = join(h.cwd, name);
    h.env['VIBEDIFF_' + name.toUpperCase()] = path;
    writeFileSync(
      path,
      `#!${process.execPath}
if(process.argv[2]==='--version')console.log('${name} 1.0.0');
else {${code}}`,
      { mode: 0o700 }
    );
  };
  tool(
    'sem',
    `
    const [pair]=JSON.parse(require('node:fs').readFileSync(0));
    if(process.env.T3CODE_THREAD_ID || process.env.PATCH || process.cwd()===${JSON.stringify(h.cwd)})process.exit(1);
    if(pair.afterContent!==${JSON.stringify(head)} || pair.beforeContent!==pair.afterContent.replace('>=','>'))process.exit(2);
    const change={filePath:pair.filePath,entityName:'page',entityType:'function',changeType:'modified',startLine:2,endLine:4};
    console.log(JSON.stringify({changes:[change,{...change,entityName:'outside',startLine:8,endLine:10}]}));
  `
  );
  tool('diffr', "console.error('private tool output'); process.exit(1);");
  const { request, warnings, engines } = h.run('prepare', '--pr', 'team/gallery#29');
  assert.deepEqual(engines, { sem: '1.0.0', files: 1, eligible: 1 });
  assert.match(warnings.join(' '), /diffr could not analyze/);
  const input = readFileSync(request, 'utf8');
  assert.doesNotMatch(input, /private context|private tool output|outside"/);
  const [{ entities, patch }] = JSON.parse(input.split('\n\n').at(-1)).files;
  assert.deepEqual(entities, [
    { name: 'page', kind: 'function', change: 'modified', side: 'new', line: 3, declaration: 2 },
  ]);
  assert.match(patch, /return n >= 2/);
  assert.ok(h.events().some(e => e.args.at(-1) === 'repos/fork/gallery/contents/read.ts?ref=' + 'a'.repeat(40)));
});

test('PR callers come from the pinned fork and stay out of portable files and reviewer prompts', t => {
  const h = harness();
  t.after(h.dispose);
  h.behavior('callers');
  const { request, session } = h.run('prepare', '--pr', 'team/gallery#29', '--callers');
  const endpoints = h.events().map(e => e.args.at(-1));
  assert.ok(endpoints.includes('repos/fork/gallery/git/trees/' + 'a'.repeat(40) + '?recursive=1'));
  assert.ok(endpoints.includes('repos/fork/gallery/git/blobs/' + 'c'.repeat(40)));
  const meta = JSON.parse(readFileSync(join(request, '..', 'capture.json'), 'utf8'));
  const fn = meta.snapshot.impact.symbols.find(s => s.name === 'gallery');
  assert.ok(fn.references.some(r => r.path === 'client.ts' && r.kind === 'Caller'));
  const review = JSON.parse(readFileSync(example, 'utf8'));
  review.snapshot = meta.snapshot.id;
  writeFileSync(join(request, '..', 'review.json'), JSON.stringify(review));
  const { file } = h.run('finish', session);
  for (const path of [file, request]) assert.doesNotMatch(readFileSync(path, 'utf8'), /beyondPatch/);
});

test('a pinned PR archive finds a distant caller outside the small sampling budget', t => {
  const h = harness();
  t.after(h.dispose);
  h.behavior('archive');
  const files = Object.fromEntries(
    Array.from({ length: 32 }, (_, i) => [
      'gallery-abcdef/src/' + i + '.ts',
      strToU8(i === 31 ? 'const remote = gallery(read);' : 'export {};'),
    ])
  );
  files['gallery-abcdef/ignored.ts'] = strToU8('gallery(outsideTree);');
  writeFileSync(join(h.cwd, 'pr.zip'), zipSync(files));
  const { request } = h.run('prepare', '--pr', 'team/gallery#29', '--callers');
  const { snapshot } = JSON.parse(readFileSync(join(request, '..', 'capture.json'), 'utf8'));
  assert.equal(h.events().at(-1).args.at(-1), 'repos/fork/gallery/zipball/' + 'a'.repeat(40));
  assert.match(snapshot.impact.scope, /32 of 32/);
  const calls = snapshot.impact.symbols
    .find(s => s.name === 'gallery')
    .references.filter(r => r.kind === 'Caller');
  assert.deepEqual(
    calls.map(r => r.path),
    ['src/31.ts']
  );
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
  assert.throws(() => h.run('preview', selected.session), /belongs to another T3 thread/);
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
  const finished = h.run('finish', session);
  assert.equal(finished.tests, 3);
  const story = join(finished.file, '..', 'story.json');
  const published = readFileSync(story, 'utf8');
  writeFileSync(draft, JSON.stringify({ ...JSON.parse(readFileSync(example, 'utf8')), title: 'Revised' }));
  assert.throws(() => h.run('finish', session, '--out', finished.file), /EEXIST/);
  assert.equal(readFileSync(story, 'utf8') === published, true, 'A failed export replaced the saved review');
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
  try {
    await first.json('comment', question);
    await t.waitFor(() => assert.ok(h.events().some(e => e.args[1] === 'send')), { timeout: 5000 });
  } finally {
    await first.close();
  }
  const second = await h.serve(session);
  t.after(second.close);
  const previous = await second.json('comment', question);
  assert.match(previous.error ?? '', /interrupted.*Check T3/i);
  assert.equal(h.events().filter(e => e.args[1] === 'send').length, 1);
  h.behavior('');
  await second.json('comment', {
    ...question,
    root: question.id,
    id: 'f'.repeat(32),
    question: 'What should I test?',
  });
  await t.waitFor(
    async () => {
      const state = await second.json('state');
      assert.equal(state.messages.length, 2);
      assert.ok(state.messages[1].answer);
    },
    { timeout: 5000 }
  );
});

test('two listeners recover a stopped writer and reserve only one follow-up for a discussion', async t => {
  const h = harness();
  t.after(h.dispose);
  const { session, file } = h.finish(true);
  const owner = spawnSync(process.execPath, ['--version']).pid;
  const root = 'a'.repeat(32);
  const range = { file: 'f2', start: 6, end: 7 };
  const entry = { id: root, root, question: 'Which page?', at: Date.now(), range };
  writeFileSync(join(file, '..', 'messages', root + '.json'), JSON.stringify({ owner, entries: [entry] }));
  writeFileSync(join(file, '..', 'publication.lock'), JSON.stringify({ owner }));
  const readers = await Promise.all([h.serve(session), h.serve(session)]);
  for (const reader of readers) t.after(reader.close);
  assert.match((await readers[0].json('state')).messages[0].error, /interrupted/);
  h.behavior('in-flight');
  const attempts = await Promise.all(
    readers.map((reader, i) =>
      reader.request('comment', { id: String(i).repeat(32), root, range, question: 'Follow-up ' + i })
    )
  );
  assert.deepEqual(attempts.map(res => res.status).sort(), [200, 400]);
  assert.match((await attempts.find(res => res.status === 400).json()).error, /still pending/);
  await t.waitFor(() => assert.equal(h.events().filter(e => e.args[1] === 'send').length, 1));
  assert.equal((await readers[1].json('state')).messages.length, 2);
});

test('the loopback gateway accepts only same-origin, anchored, idempotent comments on the pinned thread', async t => {
  const h = harness();
  t.after(h.dispose);
  const { session } = h.finish(true);
  const { url, close, request, json } = await h.serve(session);
  t.after(close);
  const origin = new URL(url).origin;
  const question = { id: 'a'.repeat(32), range: { file: 'f2', start: 6, end: 7 }, question: 'Why this?' };
  const post = (q, from = origin) => request('comment', q, { origin: from });
  assert.equal((await request('?view=story')).status, 200);
  assert.equal((await request('comment', question, { 'content-type': 'text/plain' })).status, 403);
  assert.match((await json('comment', 'x'.repeat(1024 * 1024), 400)).error, /too large/);
  assert.equal((await fetch(origin + '/data')).status, 404);
  assert.equal((await post(question, 'https://example.invalid')).status, 403);
  // Both loopback hostnames work in T3, but their origins are distinct.
  assert.equal((await post(question, origin.replace('127.0.0.1', 'localhost'))).status, 403);
  assert.equal((await post({ ...question, thread: 'different' })).status, 400);
  assert.equal((await post({ ...question, range: { ...question.range, end: 410 } })).status, 400);
  assert.equal(h.events().filter(e => e.args[1] === 'send').length, 0);
  const responses = await Promise.all([post(question), post(question)]);
  assert.deepEqual(
    responses.map(r => r.status),
    [200, 200]
  );
  const messages = async () => (await json('state')).messages;
  await t.waitFor(
    async () => {
      assert.ok((await messages())[0].answer);
    },
    { timeout: 5000 }
  );
  const turns = h.events().filter(e => e.args[1] === 'send');
  assert.equal(turns.length, 1);
  assert.equal(turns[0].args[2], 'origin');
  assert.equal((await post(question)).status, 200);
  for (const change of [
    { question: 'New question' },
    { range: { ...question.range, start: 5 } },
    { root: 'f'.repeat(32) },
  ])
    assert.equal((await post({ ...question, ...change })).status, 400);
  assert.equal(h.events().filter(e => e.args[1] === 'send').length, 1);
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

test('a review reserves one turn, validates the entire batch and never guesses or retries missing replies', async t => {
  const h = harness();
  t.after(h.dispose);
  const { session } = h.finish(true);
  const { close, request, json } = await h.serve(session);
  t.after(close);
  const comments = [
    { kind: 'Question', range: { file: 'f2', start: 8, end: 9 }, question: 'What if four?' },
    { kind: 'Write test', range: { file: 'f4', start: 18, end: 18 }, question: 'Assert next is null.' },
  ];
  const batch = { id: 'd'.repeat(32), comments };
  const post = input => request('batch', input);
  const state = async () => (await json('state')).messages;
  assert.equal((await post({ ...batch, thread: 'another' })).status, 400);
  assert.equal(
    (
      await post({
        ...batch,
        comments: [...comments, { ...comments[0], range: { file: 'f1', start: 100, end: 101 } }],
      })
    ).status,
    400
  );
  assert.deepEqual(await state(), []);
  const [a, b] = await Promise.all([post(batch), post(batch)]);
  const entries = await a.json();
  assert.deepEqual(
    (await b.json()).map(m => m.id),
    entries.map(m => m.id)
  );
  await t.waitFor(
    async () => {
      const messages = await state();
      assert.match(messages.find(m => m.id === entries[0].id).answer ?? '', /src\/page.ts.*Question/);
      assert.match(messages.find(m => m.id === entries[1].id).answer ?? '', /test\/gallery.test.ts.*Write test/);
    },
    { timeout: 5000 }
  );
  const sent = h.events().filter(e => e.args[1] === 'send');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].args[2], 'origin');
  assert.match(sent[0].input, /Write test add only/);
  assert.match(sent[0].input, /window.length >= size/);
  assert.match(sent[0].input, /confirmed checkout/);
  assert.equal((await post({ ...batch, comments: [comments[0]] })).status, 400);
  const discussion = [comments[0], { ...comments[1], kind: 'Suggestion' }];
  for (const [i, behavior] of ['missing-reply', 'duplicate-reply', 'blank-reply'].entries()) {
    h.behavior(behavior);
    const invalid = { id: String(i).repeat(32), comments: discussion };
    const ids = (await (await post(invalid)).json()).map(m => m.id);
    await t.waitFor(
      async () => {
        const errors = (await state()).filter(
          m => ids.includes(m.id) && m.error?.includes('one answer per comment')
        );
        assert.equal(errors.length, 2);
      },
      { timeout: 5000 }
    );
    await post(invalid);
    const turns = h.events().filter(e => e.args[1] === 'send');
    assert.equal(turns.length, 1);
    assert.match(turns[0].input, /Do not run commands, call tools or change files/);
  }
});
