import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { run } from './command.ts';
import { isolated, materialize, type Pair } from './engines.ts';
import type { PatchFile } from './snapshot.ts';

type Fold = { start: number; end: number; label: string };
export type Structure = {
  tags: string[];
  folds: Fold[];
  highlights: Record<number, [number, number][]>;
  fallback?: true;
};

// diffr v3 ranges are zero-based, half-open and use UTF-8 byte columns.
// Store only decorations on existing rows. The trees, unmodified source,
// generated labels and alternate line numbering never enter the Story.
type Region = {
  kind: string;
  start: { line: number; column: number };
  end: { line: number; column: number };
  fold_state_id: number;
  tags?: string[];
  visibility?: { collapsed?: boolean };
  changed?: { line: number; start_column: number; end_column: number }[];
  children?: Region[];
};
type Text = { text: string; root: Region };
type FileInfo = { file: { lhs?: { path: string }; rhs?: { path: string } }; tags?: string[] };
type TextDiff = { type: string; lhs?: Text; rhs?: Text; stats: { fallback?: unknown } };

function decorations(file: PatchFile, diff: TextDiff, tags: string[]): Structure {
  const highlights: Structure['highlights'] = {};
  const folds: Fold[] = [];
  if (diff.stats.fallback) return { tags, folds, highlights, fallback: true };
  const candidates = new Map<number, Fold & { old?: [number, number]; new?: [number, number] }>();
  for (const side of ['old', 'new'] as const) {
    const source = side === 'old' ? diff.lhs : diff.rhs;
    if (!source) continue;
    const index = new Map<number, number>();
    file.rows.forEach((row, i) => {
      if (row[side]) index.set(row[side]! - 1, i);
    });
    const stack = [source.root];
    while (stack.length) {
      const part = stack.pop()!;
      if (part.children) for (const child of part.children) stack.push(child);
      for (const { line, start_column: a, end_column: b } of part.changed ?? []) {
        const i = index.get(line);
        if (i === undefined || !Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b <= a) continue;
        const row = file.rows[i];
        if (!file.added || !file.removed || (row.old && row.new) || row.text.length > 1800) continue;
        const bytes = Buffer.from(row.text);
        if (b > bytes.length || (bytes[a] & 192) === 128 || (bytes[b] & 192) === 128) continue;
        const start = bytes.toString('utf8', 0, a).length;
        const end = bytes.toString('utf8', 0, b).length;
        if (start <= row.text.search(/\S/) && end >= row.text.trimEnd().length) continue;
        (highlights[i] ??= []).push([start, end]);
      }
      if (part.kind !== 'fold' || part === source.root || !Number.isInteger(part.fold_state_id)) continue;
      const test = part.tags?.includes('test-bodies:test');
      if (!test && !part.visibility?.collapsed && !part.tags?.includes('context:body')) continue;
      if (part.start.column !== 0 || part.end.column !== 0) continue;
      const first = index.get(part.start.line),
        last = index.get(part.end.line - 1);
      if (first === undefined || last === undefined || last < first) continue;
      const prior = candidates.get(part.fold_state_id);
      candidates.set(part.fold_state_id, {
        ...prior,
        [side]: [part.start.line + 1, part.end.line],
        start: Math.min(first, prior?.start ?? first),
        end: Math.max(last, prior?.end ?? last),
        label: test ? 'Test body' : (prior?.label ?? 'Code block'),
      });
    }
  }
  for (const spans of Object.values(highlights)) spans.sort((a, b) => a[0] - b[0]);
  // Prefer complete test bodies and discard nested/overlapping suggestions.
  // Never fold across a hunk boundary or hide the entire patch.
  const used = new Set<number>();
  for (const fold of [...candidates.values()].sort(
    (a, b) =>
      Number(b.label === 'Test body') - Number(a.label === 'Test body') || a.start - b.start || b.end - a.end
  )) {
    const { start, end } = fold;
    if (end - start < 2 || (start === 0 && end === file.rows.length - 1)) continue;
    const rows = file.rows.slice(start, end + 1);
    // A moved block can have the same fold ID in two distant parts of the
    // hunk. Never absorb intervening edits into the proposed fold.
    if (
      rows.some(
        (r, i) =>
          (i && r.hunk) ||
          used.has(start + i) ||
          (r.old && fold.old && (r.old < fold.old[0] || r.old > fold.old[1])) ||
          (r.new && fold.new && (r.new < fold.new[0] || r.new > fold.new[1]))
      )
    )
      continue;
    if (rows.every(r => r.old && r.new)) fold.label = 'Unchanged lines';
    else if (rows.every(r => !r.new)) fold.label = 'Removed lines';
    rows.forEach((_, i) => used.add(start + i));
    folds.push({ start, end, label: fold.label });
  }
  return { tags, folds: folds.sort((a, b) => a.start - b.start), highlights };
}

async function compare(executable: string, pairs: Pair[]) {
  // An isolated index lets one diffr process classify all paths (including
  // adds/deletes) without borrowing the real repository, index or plugins.
  return isolated(async options => {
    const git = (...args: string[]) => run('git', args, { ...options, timeout: 10_000 });
    await git('init', '--quiet', '--template=');
    const tree = async (side: 'old' | 'new') => {
      for (const pair of pairs) {
        const text = pair[side];
        if (text !== undefined)
          materialize(
            options.cwd,
            side === 'old' ? (pair.file.previous ?? pair.file.path) : pair.file.path,
            text
          );
      }
      await git('add', '--all', '--force', '--', '.');
      return (await git('write-tree')).trim();
    };
    const base = await tree('old');
    for (const path of readdirSync(options.cwd))
      if (path !== '.git') rmSync(join(options.cwd, path), { recursive: true });
    const head = await tree('new');
    return run(executable, ['--format', 'ndjson', '--jobs', '2', base, head], {
      ...options,
      limit: 40_000_000,
      timeout: 20_000,
    });
  });
}

export async function structuralDiff(executable: string, pairs: Pair[]) {
  const rows = (await compare(executable, pairs)).trim().split('\n');
  const header = JSON.parse(rows.shift()!);
  const end = JSON.parse(rows.pop()!);
  if (
    header.type !== 'start' ||
    header.version !== 3 ||
    end.type !== 'complete' ||
    end.failed ||
    end.succeeded !== rows.length
  )
    throw new Error('Incomplete diffr output');
  const path = (info: FileInfo) => info.file.rhs?.path ?? info.file.lhs?.path;
  const tags = new Map<string, string[]>();
  for (const info of header.files as FileInfo[]) {
    tags.set(
      path(info)!,
      (info.tags ?? []).filter(tag =>
        ['test', 'integration', 'e2e', 'generated', 'vendored', 'docs'].includes(tag)
      )
    );
  }
  const byPath = new Map(pairs.map(p => [p.file.path, p]));
  const results = new Map<PatchFile, Structure>();
  for (const raw of rows) {
    const entry = JSON.parse(raw);
    const diff: TextDiff = entry.diff;
    const pair = byPath.get(path(entry)!);
    if (!pair || entry.type !== 'file' || diff.type !== 'text') continue;
    if (diff.lhs?.text !== pair.old || diff.rhs?.text !== pair.new) continue;
    results.set(pair.file, decorations(pair.file, diff, tags.get(pair.file.path) ?? []));
  }
  if (!results.size) throw new Error('No diffr results matched the snapshot');
  for (const { file } of pairs)
    file.structure = results.get(file) ?? {
      tags: tags.get(file.path) ?? [],
      highlights: {},
      folds: [],
      fallback: true,
    };
}
