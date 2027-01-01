import { z } from 'zod';
import { run } from './command.ts';
import { isolated, materialize, type Pair } from './engines.ts';
import type { PatchFile } from './snapshot.ts';

const category = z.enum(['added', 'modified', 'deleted', 'moved', 'renamed', 'reordered']);
const line = z.number().int().positive();
const label = z.string().min(1).max(250);
const change = z.object({
  entityId: z.string().optional(),
  filePath: z.string(),
  oldFilePath: z.string().nullish(),
  entityName: label,
  oldEntityName: label.nullish(),
  entityType: label,
  startLine: line,
  endLine: line,
  oldStartLine: line.nullish(),
  oldEndLine: line.nullish(),
  changeType: category,
  structuralChange: z.boolean().nullish(),
});

export type EntityChange = {
  name: string;
  qualified?: string;
  previous?: string;
  from?: string;
  kind: string;
  change: z.infer<typeof category>;
  side: 'new' | 'old';
  line: number;
  declaration: number;
  structureUnchanged?: true;
};

// Feed the exact contents from capture, including staged changes, a merge
// base, or a fork's head. Never ask sem to resolve a moving Git reference.
export async function semanticDiff(executable: string, pairs: Pair[]) {
  const input = pairs.map(({ file, old, new: after }) => ({
    filePath: file.path,
    oldFilePath: file.previous,
    status: file.previous ? 'renamed' : file.status.toLowerCase(),
    beforeContent: old ?? null,
    afterContent: after ?? null,
  }));
  const result = await isolated(options =>
    run(executable, ['diff', '--stdin', '--json'], {
      ...options,
      input: JSON.stringify(input),
      limit: 32_000_000,
      timeout: 15_000,
    })
  );
  const { changes } = z.object({ changes: z.array(z.unknown()) }).parse(JSON.parse(result));
  const current = new Map(pairs.map(({ file }) => [file.path, file]));
  const prior = new Map(pairs.map(({ file }) => [file.previous ?? file.path, file]));
  const entities = new Map<PatchFile, EntityChange[]>();
  let count = 0,
    valid = 0;
  for (const item of changes) {
    const parsed = change.safeParse(item);
    if (!parsed.success) continue;
    valid++;
    const c = parsed.data;
    if (['orphan', 'chunk', 'preamble', 'import', 'export'].includes(c.entityType)) continue;
    const removed = c.changeType === 'deleted';
    const file = removed
      ? (prior.get(c.oldFilePath ?? c.filePath) ?? current.get(c.filePath))
      : current.get(c.filePath);
    if (!file || (entities.get(file)?.length ?? 0) >= 80) continue;
    // A declaration can be outside a hunk. Anchor only to an edited line
    // inside the entity, on the correct side of the authoritative patch.
    const head = !removed && file.rows.find(r => !r.old && r.new && r.new >= c.startLine && r.new <= c.endLine);
    const before = removed ? c.startLine : c.oldStartLine;
    const end = removed ? c.endLine : c.oldEndLine;
    const base =
      !head && before && end
        ? file.rows.find(r => !r.new && r.old && r.old >= before && r.old <= end)
        : undefined;
    if (!head && !base) continue;
    const list = entities.get(file) ?? [];
    // sem names methods with their file, enclosing type and member, e.g.
    // panel.ts::class::Inbox::render. Keep the bare identifier for search.
    const path = c.entityId?.split('::').slice(2);
    list.push({
      name: c.entityName,
      qualified:
        path && path.length > 1 && path.at(-1) === c.entityName ? path.join('.').slice(0, 250) : undefined,
      kind: c.entityType,
      change: c.changeType,
      previous: c.oldEntityName && c.oldEntityName !== c.entityName ? c.oldEntityName : undefined,
      from: c.oldFilePath && c.oldFilePath !== file.path && prior.has(c.oldFilePath) ? c.oldFilePath : undefined,
      side: head ? 'new' : 'old',
      line: head ? head.new! : base!.old!,
      declaration: head ? c.startLine : before!,
      structureUnchanged: c.changeType === 'modified' && c.structuralChange === false ? true : undefined,
    });
    entities.set(file, list);
    if (++count === 800) break;
  }
  if (changes.length && !valid) throw new Error('Unrecognized sem output');
  for (const [file, list] of entities) file.entities = list.sort((a, b) => a.line - b.line);
}

const node = z.object({
  id: z.string(),
  name: label,
  entityType: label,
  filePath: z.string(),
  startLine: line,
  endLine: line,
});
const edge = z.object({ fromEntity: z.string(), toEntity: z.string(), refType: z.string() });
type Node = z.infer<typeof node>;

// Work only with complete, selected-head sources. Sparse grep excerpts cannot
// be parsed in isolation. The graph is ephemeral, the report keeps only the
// bounded paths and snippets a reviewer can inspect.
export async function callGraph(executable: string, sources: Map<string, string>) {
  const result = await isolated(async options => {
    for (const [path, source] of sources) materialize(options.cwd, path, source);
    return run(executable, ['graph', '--json'], { ...options, limit: 24_000_000, timeout: 15_000 });
  });
  const graph = z.object({ entities: z.array(z.unknown()), edges: z.array(edge) }).parse(JSON.parse(result));
  const byFile = new Map<string, Node[]>();
  const nodes = new Map<string, Node>();
  for (const raw of graph.entities) {
    const n = node.safeParse(raw);
    if (!n.success || !sources.has(n.data.filePath)) continue;
    const item = n.data;
    nodes.set(item.id, item);
    if (!byFile.has(item.filePath)) byFile.set(item.filePath, []);
    byFile.get(item.filePath)!.push(item);
  }
  const incoming = new Map<string, Node[]>();
  for (const { fromEntity, toEntity, refType } of graph.edges) {
    const from = nodes.get(fromEntity);
    if (refType !== 'calls' || !from || !nodes.has(toEntity)) continue;
    if (!incoming.has(toEntity)) incoming.set(toEntity, []);
    incoming.get(toEntity)!.push(from);
  }
  return (path: string, name: string, at: number) => {
    const hits = byFile
      .get(path)
      ?.filter(n => (n.name === name || n.name.endsWith('.' + name)) && n.startLine <= at && at <= n.endLine);
    if (hits?.length !== 1) return;
    const target = hits[0];
    const direct = new Set(incoming.get(target.id));
    // A test may exercise the change through an unchanged intermediate
    // function. Keep the shortest witness and stop on cycles.
    const seen = new Set([target.id]);
    const queue = [{ node: target, via: [] as string[] }];
    const tests: { node: Node; via: string[] }[] = [];
    for (let i = 0; i < queue.length && tests.length < 8; i++) {
      const entry = queue[i];
      for (const caller of incoming.get(entry.node.id) ?? []) {
        if (seen.has(caller.id)) continue;
        seen.add(caller.id);
        const via = [entry.node.name, ...entry.via];
        if (caller.entityType === 'test') {
          tests.push({ node: caller, via });
          if (tests.length === 8) break;
        } else if (via.length < 6 && queue.length < 500) queue.push({ node: caller, via });
      }
    }
    return { direct: [...direct].filter(n => n.entityType !== 'test' && n.id !== target.id), tests };
  };
}
