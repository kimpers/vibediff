import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  unlinkSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capture } from '../src/engine/snapshot.ts';
import { harness } from './harness.ts';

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

test('a body-only edit finds its original test across CRLF lines and spaces in the path', async t => {
  const { cwd, git, write } = checkout(t);
  mkdirSync(join(cwd, 'my a'));
  const path = 'my a/widget.rs';
  const body = n =>
    [
      '#[tokio::test]',
      'async fn it_renders_all_items() {',
      ...Array.from({ length: 19 }, (_, i) => '    items.push(' + i + ');'),
      '    assert_eq!(items.len(), ' + n + ');',
      '}',
      '',
    ].join('\r\n');
  write(path, body(2));
  write('tests/list.py', 'def test_empty_list():\n    assert render([]) == []\n');
  git('add', '.');
  git('commit', '-qm', 'test: seed');
  write(path, body(19));
  unlinkSync(join(cwd, 'tests/list.py'));
  const view = await capture({ cwd });
  const rust = view.files.find(f => f.path === path);
  assert.ok(rust, view.files.map(f => f.path).join(', '));
  assert.equal(rust.previous, undefined);
  assert.ok(!rust.rows.some(r => r.text.includes('it_renders_all_items')));
  assert.equal(rust.tests[0].name, 'it_renders_all_items');
  assert.equal(rust.tests[0].declaration, 2);
  assert.equal(rust.rows[rust.tests[0].start].new, 22);
  assert.equal(rust.tests[0].status, 'changed');
  const deleted = view.files.find(f => f.path.endsWith('.py')).tests[0];
  assert.deepEqual([deleted.name, deleted.status, deleted.side], ['test_empty_list', 'removed', 'old']);
});

test('a connected pass keeps its original Git base across commits and scopes edit requests to its checkout', async t => {
  const h = harness();
  t.after(h.dispose);
  const { cwd, git, write } = checkout(t);
  write('page.ts', 'export const size = 1;\n');
  git('add', '.');
  git('commit', '-qm', 'test: original page');
  const base = git('rev-parse', 'HEAD');
  write('page.ts', 'export const size = 2;\n');
  const first = h.run('--repo', join(cwd, 'tests'), '--connect', '--no-serve');
  git('commit', '-qam', 'test: first pass');
  const next = h.run('prepare', '--since', first.session);
  assert.equal(next.unchanged, 1);
  assert.ok(!readFileSync(next.request, 'utf8').includes(cwd));
  assert.ok(!readFileSync(first.file, 'utf8').includes(cwd));
  write('page.ts', 'export const size = 3;\n');
  git('add', '.');
  const staged = h.run('prepare', '--since', first.session, '--repo', cwd, '--staged');
  assert.equal(staged.files, 1);
  const other = checkout(t);
  assert.throws(() => h.run('prepare', '--since', first.session, '--repo', other.cwd), /same checkout/);
  const { json, close } = await h.serve(first.session);
  t.after(close);
  await json('batch', {
    id: '1'.repeat(32),
    comments: [{ kind: 'Request change', range: { file: 'f1', start: 1, end: 1 }, question: 'Use size 3' }],
  });
  await t.waitFor(() => assert.ok(h.events().some(e => e.args[1] === 'send')), { timeout: 5000 });
  const input = h.events().find(e => e.args[1] === 'send').input;
  const target = JSON.parse(input.split('\n\n').at(-1));
  assert.equal(target.checkout, realpathSync(cwd));
  assert.equal(target.head, 'Working tree');
  assert.equal(target.base, base);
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

test('piped Git patches retain paths with mnemonic prefixes and metadata-only changes', async t => {
  const s = await capture({ cwd: process.cwd(), patch: 'sample/paging.diff' });
  assert.deepEqual(
    s.files.map(f => f.path),
    ['src/gallery.ts', 'src/page.ts', 'test/fixture.ts', 'test/gallery.test.ts']
  );
  assert.ok(!s.files.some(f => f.previous));

  const { cwd, write } = checkout(t);
  write(
    'metadata.diff',
    'diff --git c/my a/photo.png i/my a/photo.png\n' +
      'Binary files c/my a/photo.png and i/my a/photo.png differ\n' +
      'diff --git a/tool kit/run a/tool kit/run\nold mode 100644\nnew mode 100755\n'
  );
  const { files } = await capture({ cwd, patch: 'metadata.diff' });
  assert.deepEqual(
    files.map(f => f.path),
    ['my a/photo.png', 'a/tool kit/run']
  );
  assert.ok(files[0].binary);
  assert.equal(files[1].mode, '100644 → 100755');
});

test('patch input distinguishes valid replacement glyphs from undecodable source bytes', async t => {
  const { cwd, write } = checkout(t);
  const header = '--- a/sample.ts\n+++ b/sample.ts\n@@ -1 +1 @@\n-before\n+';
  write('input.diff', header + '�\n');
  assert.equal((await capture({ cwd, patch: 'input.diff' })).files[0].rows.at(-1).text, '�');
  write('input.diff', Buffer.concat([Buffer.from(header), Buffer.from([255, 10])]));
  await assert.rejects(capture({ cwd, patch: 'input.diff' }), /UTF-8/);
  for (const [line, error] of [
    ['diff --cc sample.ts', /Resolve merge conflicts/],
    ['GIT binary patch', /without --binary/],
  ]) {
    write('input.diff', line + '\n');
    await assert.rejects(capture({ cwd, patch: 'input.diff' }), error);
  }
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

test('caller exploration recovers an enclosing function and searches the staged tree outside the selected path', async t => {
  const { cwd, git, write } = checkout(t);
  git('config', 'grep.column', 'true');
  const page = value =>
    [
      'export async function takePage(items: Item[]): Promise<Page> {',
      ...Array.from({ length: 13 }, (_, i) => '  // step ' + i),
      '  const offset = n => n + items.length;',
      '  return { next: offset(' + value + ') };',
      '}',
      '',
    ].join('\n');
  write('page.ts', page(2));
  write('types.ts', 'export type Page = { next: number };\n');
  write('gallery.ts', 'const note = "private surrounding code";\nconst next = takePage(list).next;\n');
  write('before.ts', 'const page = takePage([]);\n');
  write('tests/app.test.ts', 'test("keeps offset", () => expect(takePage(rows).next).toBe(2));\n');
  git('add', '.');
  git('commit', '-qm', 'test: gallery');
  write('page.ts', page(3));
  git('add', 'page.ts');
  git('mv', 'before.ts', 'renamed.ts');
  write('gallery.ts', 'deleted caller\n');
  const options = { cwd, callers: true, staged: true, paths: ['page.ts', 'before.ts', 'renamed.ts'] };
  const staged = await capture(options);
  const [fn] = staged.impact.symbols;
  assert.equal(fn.name, 'takePage');
  assert.equal(fn.line, 16);
  assert.equal(fn.definition.line, 1);
  assert.deepEqual(fn.references.map(r => [r.kind, r.path]).sort(), [
    ['Caller', 'gallery.ts'],
    ['Caller', 'renamed.ts'],
    ['Test', 'tests/app.test.ts'],
    ['Type', 'types.ts'],
  ]);
  assert.match(fn.references.find(r => r.path === 'gallery.ts').lines[0], /private surrounding code/);
  const working = await capture({ ...options, staged: false });
  assert.ok(!working.impact.symbols[0].references.some(r => r.path === 'gallery.ts'));
});

test('a large module leaves room to explore public functions in later files', async t => {
  const { cwd, write } = checkout(t);
  write(
    'wide.diff',
    [
      '--- /dev/null',
      '+++ b/helpers.ts',
      '@@ -0,0 +1,81 @@',
      ...Array.from({ length: 81 }, (_, i) => '+function helper' + i + '() { return page(); }'),
      '--- /dev/null',
      '+++ b/page.ts',
      '@@ -0,0 +1 @@',
      '+export function page() { return []; }',
      '',
    ].join('\n')
  );
  const { impact } = await capture({ cwd, patch: 'wide.diff' });
  assert.equal(impact.symbols.length, 80);
  assert.equal(impact.symbols.find(s => s.name === 'page')?.references.length, 8);
});

test('a Rust module exposes the changed API, not inline tests, and includes test calls beyond the diff', async t => {
  const { cwd, git, write } = checkout(t);
  const rust = [
    'pub fn extensions() -> Vec<i32> {',
    '    vec![1]',
    '}',
    '',
    '#[cfg(test)]',
    'mod tests {',
    '    use super::*;',
    '    #[test]',
    '    fn supports_quarto() {',
    '        assert_eq!(extensions(), vec![1]);',
    '    }',
    '    fn helper() {',
    '        let _ = extensions();',
    '    }',
    '}',
    '',
  ].join('\n');
  write('markdown.rs', rust);
  write(
    'registry.rs',
    [
      '#[test]',
      'fn smoke() {',
      '    let values = markdown::extensions();',
      ...Array(9).fill('    // omitted'),
      '}',
      '',
      '',
      '',
      '',
      'pub fn register() {',
      '    let list = markdown::extensions();',
      '}',
      '',
    ].join('\n')
  );
  git('add', '.');
  git('commit', '-qm', 'test: original extensions');
  write('markdown.rs', rust.replaceAll('vec![1]', 'vec![1, 2]'));
  const { impact } = await capture({ cwd, callers: true });
  assert.deepEqual(
    impact.symbols.map(s => s.name),
    ['extensions']
  );
  assert.deepEqual(
    impact.symbols[0].references.map(r => [r.path, r.kind]),
    [
      ['markdown.rs', 'Test'],
      ['markdown.rs', 'Test'],
      ['registry.rs', 'Test'],
      ['registry.rs', 'Caller'],
    ]
  );
});
