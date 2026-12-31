import { basename, dirname } from 'node:path';
import { unzipSync } from 'fflate';
import { decode, run, runBytes } from './command.ts';
import { testPath } from './inventory.ts';
import type { PatchFile } from './snapshot.ts';

// This is a bounded text index, not a language server. Join by identifier and
// retain the actual surrounding source so a reader can reject false matches.
type Lines = Map<number, string>;
type Sources = Map<string, Lines | string>;
type Excerpt = { path: string; line: number; start: number; lines: string[] };
type Hit = Excerpt & { kind: 'Caller' | 'Test' | 'Type' };
type Symbol = {
  file: string;
  name: string;
  side: 'old' | 'new';
  line: number;
  definition: Excerpt;
  references: Hit[];
};
export type Impact = { scope: string; symbols: Symbol[]; extended?: true };
export type Search =
  { cwd: string; ref?: string; staged?: boolean } | { cwd: string; github: string; sha: string };

const extensions = 'js jsx ts tsx mjs cjs mts cts py rb java kt swift cs php rs go c cpp h hpp'.split(' ');
export const sourceCode = (path: string) =>
  extensions.includes(path.split('.').pop()!) &&
  !/(?:^|\/)(?:node_modules|vendor|dist|target|build|generated|\.git)\/|\.(?:min|generated)\./.test(path);
const typeKinds = 'type|interface|enum|class|struct|trait|record';
const typeDecl = new RegExp('\\b(?:' + typeKinds + ')\\s+(\\w+)');
const skip = /^(?:if|for|while|switch|catch|return|match|try|else|function|test|it|describe|expect|assert)$/;
function declaration(line: string) {
  if (line.length > 2000) return;
  const signature = line
    .trimStart()
    .replace(
      /^(?:(?:export|default|async|pub(?:\([^)]*\))?|public|private|protected|internal|static|unsafe|final|override|abstract|virtual|inline|open)\s+)+/,
      ''
    );
  const name =
    signature.match(/^(?:function\s*\*?|fn|def|fun|func(?:\s*\([^)]*\))?)\s+(\w+)/)?.[1] ??
    signature.match(/^(?:const|let|var)\s+(\w+)\s*=\s*(?:async\s*)?(?:function|\([^)]*\)\s*=>|\w+\s*=>)/)?.[1] ??
    signature.match(/^(?:[\w<>,?[\]:]+\s+)?(\w+)\s*\([^;]*\)\s*(?::[^{]+)?\s*\{/)?.[1];
  return name && !skip.test(name) ? name : undefined;
}

function excerpt(path: string, lines: Lines, line: number, radius: number): Excerpt {
  let start = line;
  while (start > line - radius && lines.has(start - 1)) start--;
  const result = [];
  for (let n = start; n <= line + radius && lines.has(n); n++) {
    const text = lines.get(n)!;
    result.push(text.length > 500 ? text.slice(0, 500) + '…' : text);
  }
  return { path, line, start, lines: result };
}

function contents(source: string): Lines {
  return new Map(source.split(/\r?\n/).map((line, i) => [i + 1, line]));
}

// A changed file can be a rename or a partial patch. Fill its gaps without
// replacing any of the actual captured rows with a later working-tree read.
function include(sources: Sources, path: string, extra: string | Lines) {
  const captured = sources.get(path);
  if (captured instanceof Map && captured.size) {
    const lines = typeof extra === 'string' ? contents(extra) : extra;
    for (const [line, text] of captured) lines.set(line, text);
    extra = new Map([...lines].sort(([a], [b]) => a - b));
  }
  sources.set(path, extra);
}

function collect(files: PatchFile[], full?: Map<string, { old?: string; new?: string }>) {
  // Include one changed function per file before taking the second from any
  // file. A long helper module must not crowd out the rest of the patch.
  const limit = 80;
  const rounds: Symbol[][] = [];
  const sources: Sources = new Map();
  const complete = new Set<string>();
  for (const file of files) {
    if (file.binary || !sourceCode(file.path)) continue;
    if (file.status === 'Added' || full?.has(file.id)) complete.add(file.path);
    const found = new Set<string>();
    const tests = new Set(file.tests.map(t => t.name));
    for (const side of ['new', 'old'] as const) {
      const all = full?.get(file.id)?.[side];
      const lines: Lines = all ? contents(all) : new Map();
      const edited = new Set<number>();
      for (const row of file.rows) {
        const n = row[side];
        if (n === null) continue;
        lines.set(n, row.text);
        if (!row.old || !row.new) edited.add(n);
      }
      if (side === 'new') sources.set(file.path, lines);
      if (testPath(file.path) || !edited.size || rounds[0]?.length === limit || found.size === limit) continue;
      const enclosing: { name: string; line: number; indent: number }[] = [];
      let previous = 0;
      for (const [line, text] of lines) {
        const indent = text.search(/\S/);
        if (line !== previous + 1) enclosing.length = 0;
        if (indent >= 0) {
          const closing = /^\s*[})]/.test(text);
          while (enclosing.length && enclosing.at(-1)!.indent >= indent + Number(closing)) enclosing.pop();
        }
        previous = line;
        const name = declaration(text);
        if (name) enclosing.push({ name, line, indent });
        const outer = enclosing.at(-1);
        if (!outer || tests.has(outer.name) || !edited.has(line) || found.has(outer.name)) continue;
        const path = side === 'old' ? (file.previous ?? file.path) : file.path;
        const round = (rounds[found.size] ??= []);
        found.add(outer.name);
        round.push({
          name: outer.name,
          file: file.id,
          side,
          line,
          definition: excerpt(path, lines, outer.line, 6),
          references: [],
        });
        if (found.size === limit || rounds[0].length === limit) break;
      }
    }
  }
  const symbols = rounds.flat().slice(0, limit);
  const names = new Map<string, Symbol[]>();
  const types = new Map<string, Symbol[]>();
  for (const symbol of symbols) {
    names.set(symbol.name, [...(names.get(symbol.name) ?? []), symbol]);
    const { lines, start, line } = symbol.definition;
    for (const type of new Set(lines[line - start].match(/\b[A-Z]\w*/g))) {
      if (type !== symbol.name) types.set(type, [...(types.get(type) ?? []), symbol]);
    }
  }
  return { symbols, names, types, sources, complete };
}

function index({ symbols, names, types, sources }: ReturnType<typeof collect>) {
  const add = (symbol: Symbol, kind: Hit['kind'], path: string, lines: Lines, line: number) => {
    if (symbol.references.filter(ref => ref.kind === kind).length >= 8) return;
    symbol.references.push({ kind, ...excerpt(path, lines, line, 3) });
  };
  for (const [path, source] of sources) {
    const lines = typeof source === 'string' ? contents(source) : source;
    const testFile = testPath(path);
    let testIndent: number | undefined;
    let previous = 0;
    for (const [line, text] of lines) {
      if (path.endsWith('.rs')) {
        if (line !== previous + 1) testIndent = undefined;
        previous = line;
        if (testIndent === undefined && /^\s*#\[.*\btest\b/.test(text)) testIndent = text.search(/\S/);
        if (testIndent !== undefined && /^\s*}/.test(text) && text.indexOf('}') <= testIndent)
          testIndent = undefined;
      }
      if (/^\s*(?:#|\/\/|\*)/.test(text) || text.length > 2000) continue;
      const type = text.match(typeDecl)?.[1];
      if (type) for (const symbol of types.get(type) ?? []) add(symbol, 'Type', path, lines, line);
      const seen = new Set<string>();
      for (const call of text.matchAll(/\b(\w+)\s*(?:<[^;()]*>)?\s*\(/g)) {
        const name = call[1];
        if (!names.has(name) || seen.has(name) || declaration(text) === name) continue;
        seen.add(name);
        for (const symbol of names.get(name)!) {
          const test = testFile || testIndent !== undefined;
          add(symbol, test ? 'Test' : 'Caller', path, lines, line);
        }
      }
    }
  }
  return symbols;
}

export function patchImpact(files: PatchFile[]): Impact {
  return { scope: 'Visible patch lines only', symbols: index(collect(files)) };
}

// Git grep keeps the search in the selected tree, including a staged-only
// comparison. Read snippets, never resolve a filename from the diff on disk.
async function local(
  search: Extract<Search, { ref?: string; staged?: boolean }>,
  { names, types, sources, complete }: ReturnType<typeof collect>
) {
  const { cwd, staged, ref } = search;
  // Only identifier tokens enter these EREs. A return type such as Promise
  // should find a declaration, never every use of Promise in the repository.
  const boundary = '(^|[^[:alnum:]_])';
  const patterns = [boundary + '(' + [...names.keys()].join('|') + ')[[:space:]]*[(<]'];
  if (types.size)
    patterns.push(
      boundary + '(' + typeKinds + ')[[:space:]]+(' + [...types.keys()].join('|') + ')([^[:alnum:]_]|$)'
    );
  const raw = await run(
    'git',
    [
      '--no-pager',
      'grep',
      '--no-color',
      '--no-column',
      '--full-name',
      '-n',
      '-z',
      '-I',
      '-C',
      '3',
      '-E',
      '-f',
      '-',
      ...(staged ? ['--cached'] : ref ? [ref] : []),
      '--',
      ...extensions.map(ext => '*.' + ext),
    ],
    { cwd, locale: 'C', input: patterns.join('\n') + '\n', accept: [1], limit: 8_000_000 }
  );
  const matches = new Map<string, Lines>();
  for (const row of raw.split('\n')) {
    const [name, n, text] = row.split('\0');
    if (!n || text === undefined) continue;
    const path = ref ? name.slice(ref.length + 1) : name;
    if (complete.has(path) || !sourceCode(path)) continue;
    if (!matches.has(path)) matches.set(path, new Map());
    matches.get(path)!.set(Number(n), text);
  }
  for (const [path, lines] of matches) include(sources, path, lines);
  return staged
    ? 'Tracked files in the index'
    : ref
      ? 'Tracked files at the selected head'
      : 'Tracked working tree';
}

async function github(
  search: Extract<Search, { github: string }>,
  { sources, complete }: ReturnType<typeof collect>
) {
  const endpoint = 'repos/' + search.github + '/git/';
  const get = (path: string, raw = false) =>
    run(
      'gh',
      [
        'api',
        '--method',
        'GET',
        ...(raw ? ['-H', 'Accept: application/vnd.github.raw+json'] : []),
        endpoint + path,
      ],
      { cwd: search.cwd, limit: raw ? 256_000 : 12_000_000, timeout: 15_000 }
    );
  const tree = JSON.parse(await get('trees/' + search.sha + '?recursive=1'));
  const folders = new Set(Array.from(sources.keys(), path => dirname(path)));
  const names = Array.from(sources.keys(), path => basename(path).split('.')[0]).filter(s => s.length > 3);
  const score = (path: string) => {
    const entry = /(?:^|\/)(?:mod|index|__init__|main|lib)\.\w+$/.test(path);
    if (folders.has(dirname(path)) && entry) return 0;
    if (names.some(name => path.includes(name))) return 1;
    return folders.has(dirname(path)) ? 2 : testPath(path) ? 3 : 4;
  };
  type Entry = { type: string; path: string; size: number; sha: string; mode: string };
  const files: Entry[] = tree.tree.filter(
    (item: Entry) =>
      item.type === 'blob' &&
      item.mode.startsWith('100') &&
      item.size <= 256_000 &&
      /^[0-9a-f]{40,64}$/.test(item.sha) &&
      sourceCode(item.path) &&
      !complete.has(item.path)
  );
  const total = tree.tree.reduce((n: number, f: Entry) => n + (f.size ?? 0), 0);
  if (
    files.length > 6 &&
    !tree.truncated &&
    total <= 48_000_000 &&
    files.reduce((n, f) => n + f.size, 0) <= 24_000_000
  ) {
    // A single pinned archive avoids guessing which neighboring packages call
    // the changed API. Read only eligible tree entries, without extracting paths.
    try {
      const data = await runBytes(
        'gh',
        ['api', '--method', 'GET', 'repos/' + search.github + '/zipball/' + search.sha],
        { cwd: search.cwd, limit: 16_000_000, timeout: 30_000 }
      );
      const eligible = new Set(files.map(f => f.path));
      const path = (name: string) => name.slice(name.indexOf('/') + 1);
      let remaining = 24_000_000;
      const archive = unzipSync(data, {
        filter: ({ name, originalSize }) => {
          if (!eligible.has(path(name)) || originalSize > 256_000 || originalSize > remaining) return false;
          remaining -= originalSize;
          return true;
        },
      });
      let read = 0;
      for (const [name, bytes] of Object.entries(archive)) {
        if (bytes.includes(0)) continue;
        try {
          include(sources, path(name), decode(bytes));
          read++;
        } catch {
          /* Skip non-UTF-8 source. */
        }
      }
      if (read) return 'PR head · ' + read + ' of ' + files.length + ' eligible extra files';
    } catch {
      /* Use bounded blob reads if archives are unavailable. */
    }
  }
  files.sort((a, b) => score(a.path) - score(b.path));
  let read = 0;
  // GitHub code search can point at a different revision. Only read blobs
  // named by this fork's pinned tree, with a small explicit request budget.
  for (let i = 0; i < Math.min(24, files.length); i += 4) {
    const snippets = await Promise.all(
      files.slice(i, i + 4).map(async file => get('blobs/' + file.sha, true).catch(() => undefined))
    );
    snippets.forEach((source, j) => {
      if (!source || source.includes('\0')) return;
      include(sources, files[i + j].path, source);
      read++;
    });
  }
  return (
    'PR head · ' +
    read +
    ' of ' +
    files.length +
    ' eligible extra files' +
    (tree.truncated ? ' (tree truncated)' : '')
  );
}

export async function explore(
  files: PatchFile[],
  full: Map<string, { old?: string; new?: string }>,
  search: Search
): Promise<Impact> {
  const collected = collect(files, full);
  let scope = 'Changed files';
  if (collected.symbols.length) {
    try {
      scope = 'github' in search ? await github(search, collected) : await local(search, collected);
    } catch {
      scope = 'Changed files only · repository search unavailable';
    }
  }
  return { scope, symbols: index(collected), extended: true };
}
