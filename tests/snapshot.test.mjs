import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capture } from '../src/engine/snapshot.ts';

function checkout(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'vd-git-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  mkdirSync(join(cwd, 'tests'));
  return { cwd, git, write: (name, contents) => writeFileSync(join(cwd, name), contents) };
}

test('capture follows Git staging, preserves names and modes, and never stages untracked files', async t => {
  const { cwd, git, write } = checkout(t);
  write('old label.txt', 'before\n');
  write('core.ts', 'export const rows = 1;\n');
  write('drop.ts', 'drop\n');
  git('add', '.');
  git('commit', '-qm', 'test: base');
  renameSync(join(cwd, 'old label.txt'), join(cwd, 'new label.txt'));
  write('core.ts', 'export const rows = 2;\n');
  unlinkSync(join(cwd, 'drop.ts'));
  git('add', '-A');
  write('core.ts', 'export const rows = 3;');
  write('icon.bin', Buffer.from([0, 1, 2]));
  write('tests/widget.spec.ts', "it('renders the last item', () => {});\n");
  const status = git('status', '--porcelain');
  const staged = await capture({ cwd, staged: true });
  assert.equal(staged.files.find(f => f.path === 'new label.txt').previous, 'old label.txt');
  assert.equal(staged.files.find(f => f.path === 'drop.ts').status, 'Deleted');
  assert.match(staged.raw, /rows = 2/);
  const tracked = await capture({ cwd });
  assert.match(tracked.warnings.join(' '), /2 untracked/);
  const all = await capture({ cwd, untracked: true });
  assert.notEqual(tracked.id, all.id);
  assert.equal(all.files.find(f => f.path === 'icon.bin').binary, true);
  assert.equal(all.files.find(f => f.path.startsWith('tests/')).tests[0].name, 'renders the last item');
  assert.ok(all.files.find(f => f.path === 'core.ts').rows.at(-1).noNewline);
  assert.equal(git('status', '--porcelain'), status);
  git('commit', '-qm', 'test: patch');
  const branch = await capture({ cwd, base: 'HEAD~1', head: 'HEAD' });
  assert.equal(branch.raw, staged.raw);
  await assert.rejects(capture({ cwd, head: 'HEAD', untracked: true }), /--base/);
});

test('test names are original declarations even when edits touch only a distant assertion', async t => {
  const { cwd, git, write } = checkout(t);
  const body = n =>
    [
      '#[tokio::test]',
      'async fn it_renders_all_items() {',
      ...Array.from({ length: 19 }, (_, i) => '    items.push(' + i + ');'),
      '    assert_eq!(items.len(), ' + n + ');',
      '}',
      '',
    ].join('\n');
  write('widget.rs', body(2));
  write('tests/list.py', 'def test_empty_list():\n    assert render([]) == []\n');
  git('add', '.');
  git('commit', '-qm', 'test: seed');
  write('widget.rs', body(19));
  unlinkSync(join(cwd, 'tests/list.py'));
  const view = await capture({ cwd });
  const rust = view.files.find(f => f.path === 'widget.rs');
  assert.ok(!rust.rows.some(r => r.text.includes('it_renders_all_items')));
  assert.equal(rust.tests[0].name, 'it_renders_all_items');
  assert.equal(rust.tests[0].declaration, 2);
  assert.equal(rust.rows[rust.tests[0].start].new, 22);
  assert.equal(rust.tests[0].status, 'changed');
  const deleted = view.files.find(f => f.path.endsWith('.py')).tests[0];
  assert.deepEqual([deleted.name, deleted.status, deleted.side], ['test_empty_list', 'removed', 'old']);
});

test('body edits stay with wrapped test declarations and subtests, excluding private helpers', async t => {
  const { cwd, git, write } = checkout(t);
  const fixtures = {
    'tests/view.rs': '#[test]\nfn it_renders_all_items(\n) {\n    assert_eq!(items.len(), 2);\n}\n',
    'tests/test_view.py': 'def test_shows_items(\n    page,\n):\n    assert len(page) == 2\n',
    'tests/child.test.js': [
      "await t.test('each item', () => {",
      '  assert.equal(items.length, 2);',
      '});',
      "describe('outer', () => {",
      "  it('unchanged', () => expect(1).toBe(1));",
      '}); // group 2',
      '',
    ].join('\n'),
    'tests/ViewTest.java': [
      'class ViewTest {',
      '  @Test',
      '  public void showsItems() {',
      '    assertEquals(2, view.size());',
      '  }',
      '  private void helperMethod() {',
      '    render(2);',
      '  }',
      '}',
      '',
    ].join('\n'),
  };
  for (const [path, source] of Object.entries(fixtures)) write(path, source);
  git('add', '.');
  git('commit', '-qm', 'test: seed test declarations');
  for (const [path, source] of Object.entries(fixtures)) write(path, source.replaceAll('2', '3'));
  const { files } = await capture({ cwd });
  assert.deepEqual(Object.fromEntries(files.map(f => [f.path, f.tests.map(t => t.name)])), {
    'tests/view.rs': ['it_renders_all_items'],
    'tests/test_view.py': ['test_shows_items'],
    'tests/child.test.js': ['each item'],
    'tests/ViewTest.java': ['showsItems'],
  });
});

test('raw patches preserve distinct hunk coordinates and reject truncated input', async t => {
  const { cwd, write } = checkout(t);
  const raw = '--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n@@ -94 +94,2 @@\n c\n+d\n';
  write('input.diff', raw);
  const result = await capture({ cwd, patch: 'input.diff' });
  assert.deepEqual(
    result.files[0].rows.map(r => r.new),
    [null, 1, 94, 95]
  );
  assert.equal(result.files[0].rows.filter(r => r.hunk).length, 2);
  write('input.diff', raw.slice(0, -3));
  await assert.rejects(capture({ cwd, patch: 'input.diff' }), /line count/);
});

test('piped Git patches retain paths when diff.mnemonicPrefix is enabled', async () => {
  const s = await capture({ cwd: process.cwd(), patch: 'sample/paging.diff' });
  assert.deepEqual(
    s.files.map(f => f.path),
    ['src/gallery.ts', 'src/page.ts', 'test/fixture.ts', 'test/gallery.test.ts']
  );
  assert.ok(!s.files.some(f => f.previous));
});

test('patch input distinguishes valid replacement glyphs from undecodable source bytes', async t => {
  const { cwd, write } = checkout(t);
  const header = '--- a/sample.ts\n+++ b/sample.ts\n@@ -1 +1 @@\n-before\n+';
  write('input.diff', header + '�\n');
  assert.equal((await capture({ cwd, patch: 'input.diff' })).files[0].rows.at(-1).text, '�');
  write('input.diff', Buffer.concat([Buffer.from(header), Buffer.from([255, 10])]));
  await assert.rejects(capture({ cwd, patch: 'input.diff' }), /UTF-8/);
});

test('test inventory keeps multiline titles, named Node functions and duplicate suite cases distinct', async t => {
  const { cwd, write, git } = checkout(t);
  const sub = (suite, expected) =>
    [
      "describe('" + suite + "', () => {",
      "  it('shows the list', () => {",
      '    expect(render()).toBe(' + expected + ');',
      '  });',
      '});',
      '',
    ].join('\n');
  write('tests/list.test.ts', sub('wide', 2) + sub('narrow', 1));
  git('add', '.');
  git('commit', '-qm', 'test: two suites');
  write(
    'tests/list.test.ts',
    sub('wide', 3) +
      [
        'test(',
        '  "it_renders_all_items",',
        '  () => assert(render()),',
        ');',
        'test(async function it_handles_tabs() { await tabs(); });',
        '',
      ].join('\n')
  );
  const tests = (await capture({ cwd })).files[0].tests;
  assert.deepEqual(
    tests.map(t => [t.name, t.status]),
    [
      ['shows the list', 'changed'],
      ['shows the list', 'removed'],
      ['it_renders_all_items', 'added'],
      ['it_handles_tabs', 'added'],
    ]
  );
});
