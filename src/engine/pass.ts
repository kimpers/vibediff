import { diffArrays } from 'diff';
import { label, quote, type Range } from '../selection.ts';
import type { Exchange, ReaderData } from './session.ts';
import type { Review } from './review.ts';
import type { PatchFile, PatchRow, Snapshot } from './snapshot.ts';

type Status = 'New' | 'Updated' | 'Unchanged';
type PriorFinding = {
  number: number;
  path: string;
  title: string;
  explanation: string;
  missingTest: string;
  side: 'old' | 'new';
  line: number;
  file?: string;
};
export type Pass = {
  snapshot: string;
  files: { file: string; status: Status; rows: number[]; removed: number; wholeFile?: true }[];
  gone: string[];
  findings: PriorFinding[];
};
export type Detached = { path: string; label: string; excerpt: string; messages: Exchange[] };
export type Retained = Pick<Review, 'changes' | 'tests' | 'scenarios' | 'modules' | 'findings'>;

const key = (r: PatchRow) => JSON.stringify([!!r.old, !!r.new, r.text, !!r.noNewline]);
const testAnchors = (file: PatchFile) => JSON.stringify(file.tests.map(t => [t.name, t.side, t.declaration]));
function changes(file: PatchFile, old?: PatchFile): Pass['files'][number] {
  const id = file.id;
  if (!old) return { file: id, status: 'New', rows: [], removed: 0 };
  if (
    !file.binary &&
    old.mode === file.mode &&
    old.status === file.status &&
    old.previous === file.previous &&
    testAnchors(old) === testAnchors(file) &&
    JSON.stringify(old.rows) === JSON.stringify(file.rows)
  ) {
    return { file: id, status: 'Unchanged', rows: [], removed: 0 };
  }
  const parts = diffArrays(old.rows.map(key), file.rows.map(key), { maxEditLength: 2048 });
  if (!parts) return { file: id, status: 'Updated', rows: [], removed: 0, wholeFile: true };
  const rows: number[] = [];
  let offset = 0,
    removed = 0;
  for (const part of parts) {
    if (part.removed) removed += part.count;
    else {
      if (part.added) for (let i = 0; i < part.count; i++) rows.push(offset + i);
      offset += part.count;
    }
  }
  return { file: id, status: 'Updated', rows, removed };
}

// Match the selected text, its side and neighboring lines inside its hunk.
// A similar line, a repeated block or a changed selection is not a location.
function relocate(old: PatchFile, next: PatchFile, range: Range, unchanged: boolean): Range | undefined {
  if (unchanged) return { ...range, file: next.id };
  let from = range.start,
    to = range.end;
  while (from > 0 && from > range.start - 2 && !old.rows[from].hunk) from--;
  while (to < range.end + 2 && old.rows[to + 1] && !old.rows[to + 1].hunk) to++;
  const pattern = old.rows.slice(from, to + 1).map(key);
  if (pattern.length < 2) return;
  function unique(file: PatchFile) {
    const rows = file.rows.map(key);
    let found: number | undefined;
    for (let i = 0; i <= rows.length - pattern.length; i++) {
      if (rows[i] !== pattern[0]) continue;
      if (
        !pattern.every(
          (text, k) => rows[i + k] === text && (!k || !!file.rows[i + k].hunk === !!old.rows[from + k].hunk)
        )
      )
        continue;
      if (found !== undefined) return;
      found = i;
    }
    return found;
  }
  if (unique(old) !== from) return;
  const found = unique(next);
  if (found === undefined) return;
  return { ...range, file: next.id, start: found + range.start - from, end: found + range.end - from };
}

export function compare(previous: ReaderData, next: Snapshot) {
  const old = previous.report;
  if (old.source !== next.source || old.repo !== next.repo || old.url !== next.url)
    throw new Error('Use the same repository and pull request as the previous pass.');
  const prior = new Map(old.files.map(f => [f.path, f]));
  const byPath = new Map(next.files.map(f => [f.path, f]));
  const unchanged = new Map<string, string>();
  const mapped = new Map<string, PatchFile>();
  const files = next.files.map(current => {
    const before = prior.get(current.path);
    const change = changes(current, before);
    if (before) {
      mapped.set(before.id, current);
      if (change.status === 'Unchanged') unchanged.set(before.id, current.id);
    }
    return change;
  });
  const gone = old.files.filter(f => !byPath.has(f.path)).map(f => f.path);
  const findings: PriorFinding[] = old.findings.map((note, i) => ({
    number: i + 1,
    path: old.files.find(f => f.id === note.file)!.path,
    title: note.title,
    explanation: note.explanation,
    missingTest: note.missingTest,
    line: note.line,
    side: note.side,
    file: mapped.get(note.file)?.id,
  }));
  for (const note of old.followUps ?? []) {
    if (note.status === 'Addressed' || findings.some(f => f.path === note.path && f.title === note.title))
      continue;
    const { path, title, explanation, missingTest, line, side } = note;
    findings.push({
      number: findings.length + 1,
      path,
      title,
      explanation,
      missingTest,
      line,
      side,
      file: byPath.get(path)?.id,
    });
  }
  const since: Pass = { snapshot: old.id, files, gone, findings };

  // Reuse only explanations whose anchors still exist. Global intent and
  // diagrams, changed test links and all execution evidence need a new pass.
  const retained: Retained = { changes: [], tests: [], scenarios: [], modules: [], findings: [] };
  if (old.analyzed) {
    for (const f of old.files) {
      const file = unchanged.get(f.id);
      if (!file) continue;
      const { kind, title, summary, rationale, tradeoff } = f;
      const scenarios = (old.scenarios ?? []).filter(s => s.file === f.id);
      if (kind === 'Critical' && f.rows.length && !scenarios.length) continue;
      if (scenarios.some(s => s.assertions.some(a => !unchanged.has(a.file)))) continue;
      retained.changes.push({ file, kind, title, summary, rationale, tradeoff });
      for (const t of f.tests)
        retained.tests.push({ file, side: t.side, name: t.name, line: t.declaration, motivation: t.motivation });
      for (const { observation: _observation, ...s } of scenarios)
        retained.scenarios.push({
          ...s,
          file,
          assertions: s.assertions.map(a => ({ ...a, file: unchanged.get(a.file)! })),
        });
      for (const note of f.findings) retained.findings.push({ ...note, file });
      for (const m of old.modules) if (m.file === f.id) retained.modules.push({ ...m, file });
    }
  }

  const messages: Exchange[] = [];
  const detached: Detached[] = [...(previous.detached ?? [])];
  const topics = new Map<string, Exchange[]>();
  for (const m of previous.messages) {
    if (!topics.has(m.root)) topics.set(m.root, []);
    topics.get(m.root)!.push(m);
  }
  for (const thread of topics.values()) {
    const original = thread[0].range;
    const before = old.files.find(f => f.id === original.file)!;
    const after = mapped.get(original.file);
    const pending = thread.some(m => !m.answer && !m.error && !m.local);
    const range = after && !pending && relocate(before, after, original, unchanged.has(original.file));
    if (range) messages.push(...thread.map(m => ({ ...m, range })));
    else
      detached.push({
        path: before.path,
        label: label(before.rows, original),
        excerpt: quote(before.rows, original),
        messages: thread,
      });
  }
  const progress = {
    viewed: previous.progress.viewed.flatMap(id => unchanged.get(id) ?? []),
    flagged: previous.progress.flagged.flatMap(id => mapped.get(id)?.id ?? []),
    resolved: previous.progress.resolved.filter(id => messages.some(m => m.root === id)),
  };
  return { since, retained, messages, progress, detached };
}
