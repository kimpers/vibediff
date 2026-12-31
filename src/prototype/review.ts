import { label, selectionRows, type Range } from '../selection';
export type Row = { old: number | null; new: number | null; text: string; html: string };
type Diagram = { source: string; svg: string };
type Result = { base: 'orange' | 'white'; head: 'orange' | 'white' };
declare const __FIXTURE__: {
  patch: Record<string, Row[]>;
  structure: Diagram;
  compact: Diagram;
  sequence: Diagram;
  results: { oldFirst: Result; freshFirst: Result };
};
export const fixture = __FIXTURE__;

export const title = 'Deduplicate thumbnail renders';
export const sampleThreads = [
  { id: 'image-service', name: 'T3 · Image service',
    task: 'Share simultaneous thumbnail renders for the same asset. Keep different assets independent, allow retries, and preserve freshness after edits.' },
  { id: 'second-opinion', name: 'T3 · Second opinion',
    task: 'Review the proposed thumbnail change. Check whether an edit can leave the next reader with an older image, even if all submitted tests pass.' }
] as const;
export const overview = 'Two requests for the same image can start two expensive renders. This patch shares the work until it finishes, while unrelated images still render in parallel.';
export const finding = 'A late render can overwrite a newer image';
export const gap = 'The last test finishes the old render first. It never reads the cache again after both jobs finish.';
export const testSuggestion = `test('keeps the fresh image when an old render finishes last', async () => {
  const { jobs, render } = controlledRenderer();
  const service = createService(render);
  const old = service.thumbnail('fox');
  service.changed({ assetId: 'fox' });
  const fresh = service.thumbnail('fox');
  jobs[1].resolve('white');
  await fresh;
  jobs[0].resolve('orange');
  await old;
  assert.equal(await service.thumbnail('fox'), 'white');
});`;

export const order = ['cache', 'flight', 'service', 'events', 'tests', 'renderer'] as const;
export type FileId = typeof order[number];
export const categories = ['Critical', 'Glue', 'Tests', 'Test utility'] as const;
type Note = {
  path: string;
  kind: typeof categories[number];
  name: string;
  title: string;
  question: string;
  summary: string;
  rationale?: string;
  tradeoff?: string;
  depth?: 'Deep' | 'Shallow';
  api: string;
  boundary: string;
  authorReason: string;
  answer: string;
};

const notes: Record<FileId, Note> = {
  cache: {
    path: 'src/thumbnail-cache.ts', kind: 'Critical', name: 'ThumbnailCache',
    title: 'Share the work on a cache miss',
    question: 'Can an old render replace a fresh image?',
    summary: 'A cache hit still returns immediately. On a miss, get now joins a pending render by asset ID. Invalidating the asset drops both its image and the key for pending work.',
    rationale: 'Joining an existing promise saves duplicate CPU work without making other images wait for a global lock.',
    tradeoff: 'The patch also removes the version check. Forgetting a promise lets a new render start, but the old callback can still write its result. Keep the version check around the write.',
    depth: 'Deep', api: 'get(id) · invalidate(id)',
    boundary: 'Two operations hide cache lookup, work sharing and invalidation. Callers should never need to track render order.',
    authorReason: 'I removed the version check because I thought forget() made the old job harmless. It only stops new callers from joining that job. I left the image write at L22 unconditional, so the older render can still overwrite the fresh one.',
    answer: 'The previous code compared versions before writing. At L22 the write is now unconditional. If an old job finishes last, the next read gets orange instead of white.'
  },
  flight: {
    path: 'src/single-flight.ts', kind: 'Critical', name: 'SingleFlight',
    title: 'Keep one pending promise per key',
    question: 'Can an older job delete its replacement?',
    summary: 'The first caller starts the job and stores its promise. Later callers for the same key reuse it. The finally callback runs on success or failure, so a rejected job can be retried.',
    rationale: 'One map entry per active key is enough. Checking the exact promise before cleanup lets a replacement job keep its place, even when a forgotten job finishes later.',
    tradeoff: 'The map is local to one service instance. It cannot coordinate workers in other processes or stop an old callback from writing to the image cache.',
    depth: 'Deep', api: 'run(key, work) · forget(key)',
    boundary: 'Two methods hide the map, promise lifetime, retry cleanup and ownership check. The class leaves the image retention policy to its caller.',
    authorReason: 'I used promise identity because an edit can start a replacement under the same key. A plain delete in finally would let the older job erase the replacement. This protects pending jobs only.',
    answer: 'The identity check at L9 protects the pending map. A forgotten job cannot delete its successor. It can still touch the separate image cache inside the callback.'
  },
  service: {
    path: 'src/service.ts', kind: 'Glue', name: 'createService',
    title: 'Wire one coordinator into the service',
    question: 'Where does the shared work live?',
    summary: 'Create one SingleFlight per service and pass it to the cache. Requests handled by this instance can now share work.',
    depth: 'Shallow', api: 'createService(render)',
    boundary: 'The factory mostly connects dependencies. It earns its place by choosing the lifetime of the coordinator in one spot.',
    authorReason: 'I created the coordinator in the factory so requests to this service share work. A new coordinator per request would defeat deduplication. A process-wide coordinator would mix service instances.',
    answer: 'The factory creates one coordinator per service instance. Recreating it for every request would prevent the second caller from finding the first job.'
  },
  events: {
    path: 'src/events.ts', kind: 'Glue', name: 'onAssetChange',
    title: 'Forward asset changes to invalidate',
    question: 'Does the event still target the right key?',
    summary: 'The adapter forwards the same assetId to the renamed cache method. This connects existing edit notifications to the new invalidation behavior.',
    depth: 'Shallow', api: 'onAssetChange(cache)',
    boundary: 'One field crosses the boundary. The adapter keeps the event shape out of the cache, but another forwarding layer here would add little.',
    authorReason: 'I kept assetId as the key and changed the method to invalidate so the edit also detaches the pending render. The event format stays the same.',
    answer: 'The key is unchanged. Only the method name changes in this adapter. The new method drops the pending entry, while an already running render can still finish.'
  },
  tests: {
    path: 'test/thumbnails.test.ts', kind: 'Tests', name: 'Thumbnail tests',
    title: 'Check the concurrency contract',
    question: 'Do the four tests cover both finish orders?',
    summary: 'Four tests exercise the public service. Each uses controlled promises so the test decides exactly when a render settles.',
    api: 'service.thumbnail(id) · service.changed(event)',
    boundary: 'Assertions go through the public service, so the tests can survive a change to the internal map.',
    authorReason: 'I wanted to show that a request after an edit starts a separate job. I checked the fresh caller’s result and missed the third read after the old job finishes last.',
    answer: 'The final test waits for the fresh caller, but never makes a third read. Complete the fresh job first, finish the old one last, then assert that a new read still returns white.'
  },
  renderer: {
    path: 'test/renderer.ts', kind: 'Test utility', name: 'controlledRenderer',
    title: 'Control when each render settles',
    question: 'Can we reproduce the race without timers?',
    summary: 'Expose each fake render’s resolve and reject functions. Tests can finish jobs in either order without wall-clock delays.',
    api: 'controlledRenderer() → { jobs, render }',
    boundary: 'The helper controls scheduling. It leaves the real cache and coordinator in the test path.',
    authorReason: 'I exposed the jobs so the test could decide completion order without sleeps. Resolving jobs[1] first lets us reproduce the missing case with the same helper.',
    answer: 'Each job has its own promise. Resolve jobs[1], await the fresh read, and only then resolve jobs[0]. No timing assumptions or sleeps are needed.'
  }
};

function describe(id: FileId) {
  const note = notes[id];
  const rows = fixture.patch[note.path];
  return {
    ...note, id, rows, filename: note.path.split('/').at(-1)!,
    added: rows.filter(row => !row.old).length,
    removed: rows.filter(row => !row.new).length
  };
}
export type Change = ReturnType<typeof describe>;
export const changes = order.map(describe);
export const change = (id: FileId) => changes.find(item => item.id === id)!;
export const totals = changes.reduce((sum, item) => ({
  added: sum.added + item.added, removed: sum.removed + item.removed
}), { added: 0, removed: 0 });

const reasons = [
  'Checks that both callers receive the same result from one job. A second job would waste the work this patch aims to save.',
  'Finishes the owl before the fox and checks both outputs. A global lock or a shared key would mix up independent requests.',
  'Rejects the first job and expects a new job to succeed. A cached rejection would make a transient failure permanent.',
  'Checks that an edit starts a second render. This stops a new caller from joining obsolete work, but leaves the final cache value unchecked.'
];
export const tests = change('tests').rows.flatMap((row, index, rows) => {
  const match = row.text.match(/^test\('([^']+)'/);
  if (!match) return [];
  const end = rows.findIndex((line, i) => i > index && line.text === '});');
  return [{ name: match[1], start: index, end }];
}).map((test, i) => ({ ...test, reason: reasons[i] }));

// A range is indexed in the unabridged unified patch. It can start on the old
// side and end on the new side, even if those sides have the same line number.
export type Selection = Range<FileId>;
export function selectedRows(range: Selection) {
  return selectionRows(change(range.file).rows, range);
}
export function onLines(file: FileId, from: number, to = from, side: 'new' | 'old' = 'new'): Selection {
  const rows = change(file).rows;
  return { file, side, start: rows.findIndex(r => r[side] === from), end: rows.findIndex(r => r[side] === to) };
}
export const riskyWrite = onLines('cache', 20, 23);
export const removedGuard = onLines('cache', 17, 19, 'old');
export function rangeLabel(range: Selection) {
  return label(change(range.file).rows, range);
}

export function simulatedAnswer(selection: Selection, question: string, thread: typeof sampleThreads[number]) {
  const item = change(selection.file);
  const selected = selectedRows(selection).map(row => row.text).join('\n');
  if (/fix|instead|repair|solution|suggest|prevent|restore|safer/i.test(question)) {
    return 'Keep the per-key promise. Capture the asset version before starting the render and compare it again before images.set. Increment the version on every invalidation. Then add the reversed-order test with a third read.';
  }
  if (thread.id === 'image-service' && /why|intent|motivat|context|decid|reason|trade.?off|what were you/i.test(question)) {
    return item.authorReason;
  }
  if (/test|assert|prove|repro|cover|example/i.test(question)) {
    const test = tests.find(t => selection.file === 'tests' && selection.start >= t.start && selection.start <= t.end);
    return test?.reason ?? notes.tests.answer;
  }
  if (/reject|error|retry|fail(ed|ure)?\b/i.test(question) && !/race|stale/.test(question)) {
    return 'The finally handler runs even on rejection. It removes only the current promise, so the next request can retry. The third test checks that the second render succeeds.';
  }
  if (/forget|invalidate|evict|version|images.set|stale|race/i.test(selected + question)) {
    return selection.file === 'flight' ? notes.flight.answer : notes.cache.answer;
  }
  if (/why|advantage|trade|alternative|prefer/i.test(question)) return item.rationale ?? item.boundary;
  return item.answer;
}
