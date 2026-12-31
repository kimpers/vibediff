import type { PatchRow } from './snapshot.ts';

export type TestCase = {
  name: string;
  side: 'old' | 'new';
  declaration: number;
  start: number;
  end: number;
  status: 'added' | 'changed' | 'removed';
};

export function testPath(path: string) {
  return (
    /(?:^|[./_-])(?:tests?|specs?|__tests__|e2e|integration)(?:[./_-]|$)/i.test(path) ||
    /(?:Tests?|Spec)\.[^.]+$/.test(path)
  );
}

// Names always come from declarations. Keep the exact source spelling so a
// reviewer can search for a Rust symbol or a quoted JS title without guessing.
function declaration(path: string, line: string, prefix: string) {
  const call = line.match(
    /^\s*(?:await\s+)?(?:(?:Deno|Bun|QUnit|t)\.)?(?:it|test|specify|describe\.test)(?:\.(?:only|skip|todo|concurrent|serial|fails|failing|each\(.*?\)))*\s*\(\s*/
  );
  if (call) {
    const arg = line.slice(call[0].length);
    const title = arg.match(/^(['"`])((?:\\.|(?!\1)[^\\])+)\1/);
    if (title) return title[2];
    return arg.match(/^(?:async\s+)?function\s+(\w+)\s*\(/)?.[1];
  }
  if (/\.rs$/.test(path)) {
    const fn = line.match(/^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)\b/);
    if (
      fn &&
      (/#\[\s*(?:[\w:]+::)?(?:test|rstest|test_case|bench|test_log::test)\b/.test(prefix) ||
        (testPath(path) && /^(?:it|test)_/.test(fn[1])))
    )
      return fn[1];
  }
  if (/\.py$/.test(path)) return line.match(/^\s*(?:async\s+)?def\s+((?:test|it)_\w+)\s*\(/)?.[1];
  if (/\.go$/.test(path)) return line.match(/^func\s+((?:Test|Benchmark|Example|Fuzz)[\w]*)\s*\(/)?.[1];
  if (/\.rb$/.test(path))
    return (
      line.match(/^\s*(?:it|test|specify)\s+['"]([^'"]+)['"]/)?.[1] ?? line.match(/^\s*def\s+(test_\w+)/)?.[1]
    );
  if (/\.(?:java|kt|cs|php|swift)$/.test(path)) {
    const method = line
      .replace(/^\s*(?:@\w+(?:\([^)]*\))?|#?\[[^\]]+\])\s*/, '')
      .match(
        /^\s*(?:(?:public|private|protected|static|internal|async|final|void|Task|fun|func|function)\s+)+(\w+)\s*\(/
      )?.[1];
    if (
      method &&
      (/@(?:Parameterized)?Test\b|\[(?:Fact|Test|Theory|TestCase|TestMethod)\b/.test(prefix + line) ||
        (testPath(path) && /^test(?:[A-Z_0-9]|$)/.test(method)))
    )
      return method;
  }
}

// The snapshot can supply the containing file for body-only changes. The
// artifact retains only the actual diff, declaration name and source positions.
export function inventory(path: string, rows: PatchRow[], sources: { old?: string; new?: string } = {}) {
  const cases: TestCase[] = [];
  const onHead = new Map<string, TestCase[]>();
  // Adjacent replaced declarations in a single edit block can describe one
  // updated test. Equal names elsewhere may belong to different suites.
  const blocks: number[] = [];
  let block = 0;
  rows.forEach((row, i) => {
    if (row.hunk || (row.old && row.new)) block = i;
    blocks.push(block);
  });
  for (const side of ['new', 'old'] as const) {
    const other = side === 'new' ? 'old' : 'new';
    const full = sources[side]?.split(/\r?\n/);
    const visible = new Map<number, number>();
    const lines: Map<number, string> = new Map();
    if (full) full.forEach((text, i) => lines.set(i + 1, text));
    rows.forEach((row, i) => {
      const n = row[side];
      if (n !== null) {
        visible.set(n, i);
        lines.set(n, row.text);
      }
    });
    let attributes = '';
    let current: { name: string; line: number; indent: number; firstEdit?: number; end: number } | undefined;
    function finish() {
      if (current?.firstEdit === undefined) return;
      const { name, line, firstEdit, end } = current;
      const index = visible.get(line);
      const changed = index !== undefined && rows[index][other] === null;
      const key = JSON.stringify([
        name,
        index === undefined ? 'outer' : changed ? 'edit' + blocks[index] : index,
      ]);
      const matches = onHead.get(key) ?? [];
      const same = side === 'old' && matches.shift();
      if (same) {
        same.status = 'changed';
        return;
      }
      const entry: TestCase = {
        name,
        side,
        declaration: line,
        start: index ?? firstEdit,
        end,
        status: changed ? (side === 'old' ? 'removed' : 'added') : 'changed',
      };
      if (side === 'new') onHead.set(key, [...matches, entry]);
      cases.push(entry);
    }
    let previous = 0;
    for (const [n, text] of lines) {
      if (n !== previous + 1) {
        finish();
        current = undefined;
        attributes = '';
      }
      previous = n;
      const indent = text.search(/\S/);
      const annotation = /^\s*(?:#\[|@\w|\[(?:Fact|Theory|Test))/.test(text);
      const header = /\(\s*$/.test(text) ? text + (lines.get(n + 1) ?? '').trimStart() : text;
      const name = declaration(path, header, attributes);
      const closing = /^\s*[})\]]/.test(text);
      if (
        current &&
        (name || (indent >= 0 && (indent < current.indent || (indent === current.indent && !closing))))
      ) {
        finish();
        current = undefined;
      }
      if (name) current = { name, line: n, indent, end: 0 };
      const index = visible.get(n);
      if (current && index !== undefined) {
        if (rows[index][other] === null) current.firstEdit ??= index;
        current.end = index;
      }
      // Wrapped function parameters can close at the original indentation
      // on the very same line that opens the body, e.g. Playwright's }) => {.
      if (current && indent === current.indent && closing && !/(?:\{|=>|:)\s*(?:(?:\/\/|#).*)?$/.test(text)) {
        finish();
        current = undefined;
      }
      if (annotation) attributes += text;
      else if (text.trim() && !/^\s*\/\//.test(text)) attributes = '';
    }
    finish();
  }
  return cases.sort((a, b) => a.start - b.start);
}
