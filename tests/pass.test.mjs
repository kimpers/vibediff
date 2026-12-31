import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { compare } from '../src/engine/pass.ts';
import { validateReview, walkthrough } from '../src/engine/review.ts';
import { capture } from '../src/engine/snapshot.ts';
import { example, harness, source } from './harness.ts';

const json = path => JSON.parse(readFileSync(path, 'utf8'));

test('a second pass preserves matched discussions, rechecks findings and never treats a removed line as fixed', async t => {
  const h = harness();
  t.after(h.dispose);
  const first = h.finish(false);
  const initial = await h.serve(first.session);
  t.after(initial.close);
  const post = async (route, body) => {
    const result = await fetch(initial.url + route, {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { origin: new URL(initial.url).origin, 'content-type': 'application/json' },
    });
    assert.equal(result.status, 200);
  };
  const original = await (await fetch(initial.url + 'data')).json();
  const rows = original.report.files[0].rows;
  const offset = rows.findIndex(r => r.text.includes('>= size'));
  for (const [id, row] of [
    ['a', 1],
    ['b', offset],
  ]) {
    await post('comment', {
      id: id.repeat(32),
      range: { file: 'f2', start: row, end: row },
      question: 'private note ' + id,
    });
  }
  await post('progress', { viewed: ['f1', 'f2'], flagged: ['f2'], resolved: ['a'.repeat(32), 'b'.repeat(32)] });
  const patch = join(h.cwd, 'updated.diff');
  const added = 'diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-before\n+after\n';
  writeFileSync(
    patch,
    added +
      readFileSync(source, 'utf8')
        .replace('@@ -1,9 +1,8 @@', '@@ -1,9 +1,9 @@\n+// Read one extra item')
        .replace('>= size', '> size')
  );
  const second = h.run('prepare', '--since', first.session, '--patch', patch);
  assert.equal(second.unchanged, 3);
  const draft = json(second.analysis);
  const old = json(example);
  assert.equal(draft.changes.find(c => c.file === 'f2').title, 'Bound the gallery read');
  assert.equal(draft.scenarios[0].assertions[0].file, 'f5');
  Object.assign(draft.changes[0], { kind: 'Glue', title: 'Update text', summary: 'Label' });
  Object.assign(draft.changes[2], { ...old.changes[0], file: 'f3', summary: 'Look ahead.' });
  draft.scenarios.push({
    ...old.scenarios[0],
    file: 'f3',
    line: 7,
    after: old.scenarios[0].before,
    assertions: [],
  });
  draft.overview = 'Use the extra row.';
  draft.followUps[0] = { number: 1, status: 'Addressed', reason: 'Requires another row.', evidence: [] };
  const finish = () => {
    writeFileSync(second.analysis, JSON.stringify(draft));
    return h.run('finish', second.session);
  };
  assert.throws(finish, /addressed finding needs evidence/);
  draft.followUps[0].evidence.push({ file: 'f3', side: 'new', line: 7 });
  const { file } = finish();
  assert.doesNotMatch(readFileSync(file, 'utf8'), /private note|detached\.json/);
  const next = await h.serve(second.session);
  t.after(next.close);
  const data = await (await fetch(next.url + 'data')).json();
  assert.deepEqual(data.progress, { viewed: ['f2'], flagged: ['f3'], resolved: ['a'.repeat(32)] });
  assert.equal(data.messages.length, 1);
  assert.deepEqual(data.messages[0].range, { file: 'f3', start: 2, end: 2 });
  assert.equal(data.detached[0].messages[0].question, 'private note b');
  assert.match(data.detached[0].excerpt, />= size/);
  assert.equal(data.report.followUps[0].status, 'Addressed');
  assert.deepEqual(data.report.since.files[2].rows, [0, offset + 1]);
  assert.equal((await (await fetch(initial.url + 'state')).json()).messages.length, 2);

  writeFileSync(patch, '');
  const reverted = h.run('--since', first.session, '--patch', patch);
  const clean = json(join(reverted.file, '..', 'story.json'));
  assert.equal(clean.files.length, 0);
  assert.equal(clean.since.gone.length, 4);
  assert.equal(clean.followUps[0].status, 'Needs verification');
  const third = h.run('prepare', '--since', reverted.session);
  assert.equal(json(third.analysis).followUps.length, 1);
  assert.equal(json(join(third.analysis, '..', 'detached.json')).length, 2);
  assert.deepEqual(h.events(), []);
});

test('continued reviews inherit the pinned source and reject a moved T3 destination', t => {
  const h = harness();
  t.after(h.dispose);
  const { session } = h.finish(true);
  h.run('verify', session, '--scenario', '1', '--', process.execPath, resolve('sample/replay-paging.mjs'));
  const next = h.run('prepare', '--since', session);
  assert.equal(next.connected, true);
  assert.equal(next.unchanged, 4);
  const draft = json(next.analysis);
  assert.equal(draft.findings.length, 1);
  assert.ok(draft.scenarios.every(s => !s.observation));
  h.behavior('moved');
  assert.throws(() => h.run('prepare', '--since', session), /original T3 thread/);
  assert.ok(h.events().every(e => e.args[1] === 'show'));
});

test('reused analysis is all or nothing and cannot retain a link to changed tests', async () => {
  const snapshot = await capture({ cwd: process.cwd(), patch: source });
  const review = json(example);
  review.scenarios.push({ ...review.scenarios[0], file: 'f3', line: 2 });
  const previous = {
    report: walkthrough(snapshot, 'Fixture', review),
    messages: [],
    progress: { viewed: [], flagged: [], resolved: [] },
  };
  const { since, retained } = compare(previous, snapshot);
  const next = { ...snapshot, since, retained };
  const draft = {
    ...review,
    changes: [],
    tests: [],
    scenarios: [],
    modules: [],
    findings: [],
    followUps: [
      { number: 1, status: 'Open', reason: 'Same comparison', evidence: [{ file: 'f2', line: 6, side: 'new' }] },
    ],
  };
  const merged = validateReview(next, draft);
  assert.deepEqual(merged.findings, review.findings);
  assert.equal(merged.scenarios.length, review.scenarios.length);
  assert.throws(() => validateReview(next, { ...draft, findings: review.findings }), /entire analysis/);
  draft.followUps[0].status = 'Addressed';
  assert.throws(() => validateReview(next, draft), /open finding/);
  const changed = structuredClone(snapshot);
  changed.files[3].rows[18].text = '  assert.fail();';
  assert.deepEqual(compare(previous, changed).retained.changes, []);
  // A distant declaration can change in the pinned source, outside the hunk.
  const renamed = structuredClone(snapshot);
  renamed.files[3].tests[2].name = 'it_stops_after_a_partial_page';
  assert.deepEqual(compare(previous, renamed).retained.scenarios, []);
});

test('discussions with duplicate context on either pass or a pending reply stay in history', () => {
  const unit = ['start', 'read', 'return value', 'end', 'done'];
  const version = lines => ({
    id: 'rev',
    findings: [],
    files: [
      { id: 'f1', path: 'a.ts', tests: [], rows: lines.map((text, i) => ({ old: null, new: i + 1, text })) },
    ],
  });
  const unique = version(unit);
  const repeated = version([...unit, 'separator', ...unit]);
  const range = { file: 'f1', start: 2, end: 2 };
  for (const [report, next, pending] of [
    [unique, repeated, false],
    [repeated, unique, false],
    [unique, unique, true],
  ]) {
    const messages = [{ range, root: 'a', question: 'Why?', answer: pending ? undefined : 'Because.' }];
    const result = compare({ report, messages, progress: { viewed: [], flagged: [], resolved: [] } }, next);
    assert.deepEqual(result.messages, []);
    assert.equal(result.detached[0].messages[0].question, 'Why?');
  }
});
