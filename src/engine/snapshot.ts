import { createHash } from 'node:crypto';
import { createReadStream, realpathSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { applyPatch, parsePatch, reversePatch, type StructuredPatch } from 'diff';
import { z } from 'zod';
import { decode, run } from './command.ts';
import { engines, sourcePath, type Pair } from './engines.ts';
import { semanticDiff, type EntityChange } from './sem.ts';
import { structuralDiff, type Structure } from './diffr.ts';
import { inventory, testPath, type TestCase } from './inventory.ts';
import { explore, patchImpact, sourceCode, type Impact, type Search } from './impact.ts';
import type { Pass, Retained } from './pass.ts';

export type PatchRow = {
  old: number | null;
  new: number | null;
  text: string;
  hunk?: string;
  noNewline?: true;
};
export type PatchFile = {
  id: string;
  path: string;
  previous?: string;
  status: string;
  mode?: string;
  binary: boolean;
  added: number;
  removed: number;
  rows: PatchRow[];
  tests: TestCase[];
  entities?: EntityChange[];
  structure?: Structure;
};
export type Snapshot = {
  id: string;
  source: 'local' | 'github' | 'patch';
  checkout?: string;
  repo: string;
  title: string;
  base: string;
  head: string;
  url?: string;
  goals?: string[];
  impact?: Impact;
  analysis?: { sem?: string; diffr?: string; files: number; eligible: number };
  since?: Pass;
  retained?: Retained;
  warnings: string[];
  files: PatchFile[];
  raw: string;
};
export type Source = {
  cwd: string;
  pr?: string;
  patch?: string;
  staged?: boolean;
  untracked?: boolean;
  base?: string;
  head?: string;
  paths?: string[];
  callers?: boolean;
  noEngines?: boolean;
};
type Capture = Omit<Snapshot, 'id' | 'files'> & {
  search?: Search;
  context?: (file: PatchFile) => Promise<{ old: string } | { new: string }>;
  expected?: { files: number; added: number; removed: number };
};

const maxBytes = 10 * 1024 * 1024;
function checkSize(bytes: number) {
  if (bytes > maxBytes)
    throw new Error('Patch exceeds 10 MiB. Narrow the comparison with a path or smaller commit range.');
}
function patchPaths({ oldFileName: from, newFileName: to }: StructuredPatch, header?: string) {
  let prefixed;
  if (!header) {
    prefixed = (from === '/dev/null' || from?.startsWith('a/')) && (to === '/dev/null' || to?.startsWith('b/'));
  } else if (!from || !to || from === '/dev/null' || to === '/dev/null') {
    // Adds, deletes and metadata-only changes repeat one path. Match the
    // whole name so a space followed by "a/" inside it cannot split it.
    const pair = header.match(/^diff --git "?([abciwo12])\/(.+) "?([abciwo12])\/\2$/);
    const name = pair && pair[1] !== pair[3] ? pair[2] : undefined;
    prefixed = !!name;
    if (!from && !to) {
      // No ---/+++ lines. jsdiff only decodes standard or quoted Git headers.
      const path = name ?? header.match(/^diff --git (.+) \1$/)?.[1];
      return { old: path, next: path };
    }
  } else {
    const prefix = /^[abciwo12]\//;
    prefixed = prefix.test(from) && prefix.test(to) && from[0] !== to[0];
  }
  const strip = (path?: string) => (prefixed && path && path !== '/dev/null' ? path.slice(2) : path);
  return { old: strip(from), next: strip(to) };
}

function patchFile(patch: StructuredPatch, i: number, header?: string): PatchFile {
  const { old, next } = patchPaths(patch, header);
  const path = next === '/dev/null' || patch.isDelete ? old : next;
  if (!path || path === '/dev/null') throw new Error('Missing file path in patch ' + (i + 1));
  const rows: PatchRow[] = [];
  let added = 0,
    removed = 0;
  for (const hunk of patch.hunks) {
    let before = hunk.oldStart,
      after = hunk.newStart;
    let header =
      '@@ -' +
      (before - Number(!hunk.oldLines)) +
      ',' +
      hunk.oldLines +
      ' +' +
      (after - Number(!hunk.newLines)) +
      ',' +
      hunk.newLines +
      ' @@';
    for (const line of hunk.lines) {
      if (line.startsWith('\\')) {
        if (rows.length) rows[rows.length - 1].noNewline = true;
        continue;
      }
      if (line[0] === '-') removed++;
      if (line[0] === '+') added++;
      rows.push({
        old: line[0] === '+' ? null : before++,
        new: line[0] === '-' ? null : after++,
        text: line.slice(1).replace(/\r$/, ''),
        ...(header ? { hunk: header } : {}),
      });
      header = '';
    }
  }
  const status =
    patch.isCreate || old === '/dev/null'
      ? 'Added'
      : patch.isDelete || next === '/dev/null'
        ? 'Deleted'
        : patch.isRename
          ? 'Renamed'
          : patch.isCopy
            ? 'Copied'
            : 'Modified';
  const mode = [patch.oldMode, patch.newMode].filter(Boolean).join(' → ');
  if (!rows.length && !patch.isBinary && !mode && !patch.isRename && !patch.isCopy) {
    throw new Error('Unsupported or incomplete patch for ' + path);
  }
  return {
    id: 'f' + (i + 1),
    path,
    status,
    ...(mode ? { mode } : {}),
    ...(old && old !== '/dev/null' && old !== path ? { previous: old } : {}),
    binary: !!patch.isBinary,
    rows,
    added,
    removed,
    tests: [],
  };
}

async function materialize(
  { context, expected, search, ...source }: Capture,
  allowEmpty: boolean,
  noEngines = false
): Promise<Snapshot> {
  const { raw, warnings } = source;
  checkSize(Buffer.byteLength(raw));
  if (!allowEmpty && !raw.trim())
    throw new Error('No changes in this comparison. Check the base, paths, or --untracked.');
  if (/^diff --(?:cc|combined) /m.test(raw))
    throw new Error('Resolve merge conflicts before generating a review.');
  if (/^GIT binary patch$/m.test(raw))
    throw new Error('Use git diff without --binary. Binary file names are supported.');
  const patches = parsePatch(raw);
  const headers = raw.match(/^diff --git .*$/gm);
  const files = patches.map((p, i) => patchFile(p, i, headers?.[i]));
  if ((!files.length && raw.trim()) || (headers && headers.length !== files.length))
    throw new Error('Incomplete file inventory in the diff.');
  if (
    expected &&
    (files.length !== expected.files ||
      files.reduce((n, f) => n + f.added, 0) !== expected.added ||
      files.reduce((n, f) => n + f.removed, 0) !== expected.removed)
  ) {
    throw new Error(
      'GitHub returned an incomplete diff. Fetch the PR locally and review its base and head instead.'
    );
  }
  const full = new Map<string, { old?: string; new?: string }>();
  const tools = noEngines || !context || !files.length ? {} : await engines(false, source.checkout);
  const pairs: Pair[] = [];
  let eligible = 0;
  let reads = 0;
  let remaining = 12_000_000;
  for (const [i, file] of files.entries()) {
    if (file.binary) {
      warnings.push(file.path + ' is binary. Only its metadata is available.');
      continue;
    }
    if (!file.rows.length) continue;
    let sources: { old?: string; new?: string } = {};
    // Recover enclosing declarations from a pinned side. Rebuild the other
    // side in memory from the exact patch, never the moving checkout.
    const tests = testPath(file.path) || file.path.endsWith('.rs');
    const supported =
      (tools.sem || tools.diffr) &&
      sourcePath(file.path) &&
      (!file.previous || sourcePath(file.previous)) &&
      !/120000|160000/.test(file.mode ?? '');
    if (supported) eligible++;
    const whole = file.status === 'Added' || file.status === 'Deleted';
    const expand =
      remaining > 0 &&
      full.size < 128 &&
      (whole || tests || reads < 48) &&
      (supported || (search && sourceCode(file.path)));
    if (whole) {
      if (expand) {
        const text = file.rows.map(r => r.text + (r.noNewline ? '' : '\n')).join('');
        sources = file.status === 'Added' ? { new: text } : { old: text };
      }
    } else if (context && (tests || expand)) {
      try {
        if (!tests) reads++;
        const side = await context(file);
        const base = 'old' in side;
        const other = applyPatch(base ? side.old : side.new, base ? patches[i] : reversePatch(patches[i]));
        if (other === false) throw new Error('context mismatch');
        sources = base ? { ...side, new: other } : { ...side, old: other };
        // applyPatch can relocate an otherwise exact hunk. Decorations
        // require the same content at the original coordinates on both sides.
        for (const side of ['old', 'new'] as const) {
          const lines = sources[side]!.split(/\r?\n/);
          if (file.rows.some(row => row[side] && lines[row[side]! - 1] !== row.text))
            throw new Error('offset mismatch');
        }
      } catch {
        sources = {};
        if (tests) warnings.push('Only tests visible in the patch could be indexed for ' + file.path + '.');
      }
    }
    if (expand && (sources.old !== undefined || sources.new !== undefined)) {
      const bytes = Buffer.byteLength(sources.old ?? '') + Buffer.byteLength(sources.new ?? '');
      if (bytes <= remaining) {
        remaining -= bytes;
        full.set(file.id, sources);
        if (supported) pairs.push({ file, ...sources });
      }
    }
    file.tests = inventory(file.path, file.rows, tests ? sources : {});
  }
  const id = createHash('sha256')
    .update(JSON.stringify([source.source, source.repo, source.url, source.base, source.head, raw]))
    .digest('hex');
  const analysis: Snapshot['analysis'] = { files: pairs.length, eligible };
  if (pairs.length) {
    const { sem, diffr } = tools;
    const [semantic, structural] = await Promise.allSettled([
      sem && semanticDiff(sem.path, pairs),
      diffr && structuralDiff(diffr.path, pairs),
    ]);
    if (sem && semantic.status === 'fulfilled') analysis.sem = sem.version;
    if (diffr && structural.status === 'fulfilled') analysis.diffr = diffr.version;
    if (semantic.status === 'rejected')
      warnings.push('sem could not analyze this snapshot. Review the original patch and name matches.');
    if (structural.status === 'rejected')
      warnings.push('diffr could not analyze this snapshot. All original patch lines remain available.');
  }
  const impact = search
    ? await explore(files, full, search, analysis.sem ? tools.sem?.path : undefined)
    : patchImpact(files);
  return { ...source, files, id, impact, analysis: eligible ? analysis : undefined };
}

async function gitCapture(input: Source, pinnedBase?: string): Promise<Capture> {
  const cwd = realpathSync((await run('git', ['rev-parse', '--show-toplevel'], input)).trimEnd());
  const git = (args: string[], accept?: number[]) =>
    run('git', ['--no-pager', '-c', 'core.quotePath=false', ...args], { cwd, accept });
  const commit = async (ref: string) =>
    (await git(['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'])).trim();
  const head = input.head
    ? await commit(input.head)
    : (await git(['rev-parse', '-q', '--verify', 'HEAD'], [1])).trim();
  if (input.base && !head) throw new Error('A base comparison needs a committed head.');
  const base =
    pinnedBase ??
    (input.base
      ? (await git(['merge-base', await commit(input.base), head])).trim()
      : head || (await git(['hash-object', '-t', 'tree', '--stdin'])).trim());
  const args = [
    'diff',
    '--no-color',
    '--no-ext-diff',
    '--no-textconv',
    '--no-relative',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    '--find-renames',
    '--unified=6',
    '--submodule=short',
  ];
  const scope = ['--', ...(input.paths ?? [])];
  const warnings: string[] = [];
  let raw = await git([
    ...args,
    ...(input.staged ? ['--cached'] : []),
    base,
    ...(input.head ? [head] : []),
    ...scope,
  ]);
  if (!input.head && !input.staged) {
    const untracked = (await git(['ls-files', '--others', '--exclude-standard', '-z', ...scope]))
      .split('\0')
      .filter(Boolean);
    if (untracked.length && !input.untracked) {
      warnings.push(untracked.length + ' untracked file(s) excluded. Run with --untracked to include them.');
    }
    if (input.untracked) {
      let bytes = Buffer.byteLength(raw);
      for (const path of untracked) {
        if (path.endsWith('/')) throw new Error('Nested repository at ' + path + '. Narrow the comparison.');
        const patch = await git([...args, '--no-index', '--', '/dev/null', path], [1]);
        bytes += Buffer.byteLength(patch);
        checkSize(bytes);
        raw += patch;
      }
    }
  }
  const target = input.head ? head : input.staged ? 'Index' : 'Working tree';
  const repo = basename(cwd);
  return {
    source: 'local',
    checkout: cwd,
    search: input.callers ? { cwd, staged: input.staged, ref: input.head ? head : undefined } : undefined,
    repo,
    base,
    head: target,
    raw,
    warnings,
    title: input.head
      ? input.head + ' against ' + input.base
      : (input.staged ? 'Staged changes' : 'Working changes') + ' in ' + repo,
    context: async file => ({
      old: await run('git', ['cat-file', 'blob', base + ':' + (file.previous ?? file.path)], {
        cwd,
        limit: 2_000_000,
      }),
    }),
  };
}

const oid = z.string().regex(/^[0-9a-f]{40,64}$/);
const repository = z.string().regex(/^[\w.-]+\/[\w.-]+$/);
const pull = z.object({
  title: z.string(),
  changed_files: z.number().int(),
  additions: z.number().int(),
  deletions: z.number().int(),
  base: z.object({ sha: oid }),
  head: z.object({ sha: oid, repo: z.object({ full_name: repository }).nullish() }),
});
async function githubCapture({ pr, cwd, callers }: Source): Promise<Capture> {
  const gh = (args: string[]) => run('gh', args, { cwd });
  const url = pr!.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)(?:\/files)?\/?$/);
  const shorthand = pr!.match(/^(?:([\w.-]+\/[\w.-]+)#)?([1-9]\d*)$/);
  const match = url ?? shorthand;
  if (!match) throw new Error('Use a GitHub PR URL, owner/repo#123, or the PR number in a checkout.');
  const repo = repository.parse(
    match[1] || (await gh(['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner'])).trim()
  );
  const endpoint = 'repos/' + repo + '/pulls/' + match[2];
  const metadata = async () => pull.parse(JSON.parse(await gh(['api', '--method', 'GET', endpoint])));
  const before = await metadata();
  const raw = await gh(['api', '--method', 'GET', '-H', 'Accept: application/vnd.github.diff', endpoint]);
  const after = await metadata();
  if (before.base.sha !== after.base.sha || before.head.sha !== after.head.sha) {
    throw new Error('The PR changed during capture. Run the review again for the new revision.');
  }
  return {
    source: 'github',
    search: callers ? { cwd, github: before.head.repo?.full_name ?? repo, sha: before.head.sha } : undefined,
    repo,
    title: before.title,
    base: before.base.sha,
    head: before.head.sha,
    raw,
    url: 'https://github.com/' + repo + '/pull/' + match[2],
    warnings: [],
    expected: { files: before.changed_files, added: before.additions, removed: before.deletions },
    context: async file => {
      const path = file.path.split('/').map(encodeURIComponent).join('/');
      const content =
        'repos/' + (before.head.repo?.full_name ?? repo) + '/contents/' + path + '?ref=' + before.head.sha;
      return {
        new: await run(
          'gh',
          ['api', '--method', 'GET', '-H', 'Accept: application/vnd.github.raw+json', content],
          { cwd, limit: 2_000_000 }
        ),
      };
    },
  };
}

export async function capture(
  input: Source,
  { allowEmpty = false, pinnedBase }: { allowEmpty?: boolean; pinnedBase?: string } = {}
): Promise<Snapshot> {
  const { pr, patch, staged, untracked, head, base, paths } = input;
  if ((pr || patch) && ((pr && patch) || staged || untracked || head || base || paths?.length)) {
    throw new Error('Use one source. Git options apply only to local comparisons.');
  }
  if ((staged && (base || head || untracked)) || (head && (!base || untracked))) {
    throw new Error(
      'Use --staged alone, or --base REF [--head REF]. Untracked files require a working tree comparison.'
    );
  }
  if (patch) {
    const inputStream = patch === '-' ? process.stdin : createReadStream(resolve(input.cwd, patch));
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of inputStream) {
      bytes += chunk.length;
      checkSize(bytes);
      chunks.push(chunk);
    }
    const raw = decode(Buffer.concat(chunks));
    return materialize(
      {
        source: 'patch',
        title: patch === '-' ? 'Piped diff' : basename(patch),
        repo: 'Patch',
        base: 'Before',
        head: 'After',
        raw,
        warnings: [],
      },
      allowEmpty
    );
  }
  return materialize(
    pr ? await githubCapture(input) : await gitCapture(input, pinnedBase),
    allowEmpty,
    input.noEngines
  );
}
