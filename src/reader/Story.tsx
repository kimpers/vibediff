import { type ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleAlert,
  CircleCheck,
  FileCode2,
  Flag,
  FlaskConical,
  GitBranch,
  GitFork,
  GitPullRequest,
  Keyboard,
  ListTree,
  Maximize2,
  MessagesSquare,
  Minimize2,
  Notebook,
  RefreshCw,
  Save,
  Square,
  SquareCheck,
  X,
} from 'lucide-preact';
import type { Bridge } from './bridge';
import type { Draft, Progress, Question, ReaderData, Report } from '../engine/session';
import { commentRules, label, lineLabel, pending, quote } from '../selection';
import { Stats } from '../Patch';
import { DiscussionDiff, group, type Target } from './Discussions';
import { Architecture, CopyText, Finding, TestNames, TestSearch } from './Evidence';
import { Behavior, Callers, EarlierNotes, Entities, Intent, LastPass, type SymbolMatch } from './Changes';
import { messageId, ReviewDrafts, type LocalDraft } from './Batch';

type File = Report['files'][number];
type Risk = Report['findings'][number];
const headings = {
  Critical: 'Critical changes',
  Glue: 'Glue code',
  Tests: 'Tests',
  'Test utility': 'Test utilities',
};
const names = {
  notes: 'Review notes',
  tests: 'Test inventory',
  source: 'Source & connection',
  keys: 'Keyboard shortcuts',
  raw: 'Captured patch',
  drafts: 'Review drafts',
};
type Panel = keyof typeof names | Risk | SymbolMatch;

function Dialog({ name, close, children }: { name: string; close: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      class={'dialog modal-overview' + (name === names.raw ? ' modal-raw' : '')}
      aria-label={name}
      onCancel={e => {
        e.preventDefault();
        close();
      }}
      onClick={e => {
        if (e.target === ref.current) close();
      }}
    >
      <div class="dialog-inside">
        <div class="dialog-top">
          {name}
          <button class="icon-btn" aria-label="Close dialog" onClick={close}>
            <X />
          </button>
        </div>
        <div class="dialog-scroll">{children}</div>
      </div>
    </dialog>
  );
}

function Shortcuts() {
  return (
    <div class="shortcuts">
      {[
        ['J / K', 'Next or previous file'],
        ['V', 'Toggle reviewed'],
        ['F', 'Flag for later'],
        ['N', 'Review notes'],
        ['/ or T', 'Search tests'],
        ['?', 'Show shortcuts'],
        ['Shift + click', 'Extend a selection'],
        ['↑ / ↓', 'Move through a focused diff'],
        ['Shift + ↑ / ↓', 'Extend a range, then press Enter to comment'],
        ['Ctrl / ⌘ + Enter', 'Submit the current comment'],
        ['Esc', 'Close dialog or cancel comment'],
      ].map(([key, text]) => (
        <div key={key}>
          <span>{text}</span>
          <kbd>{key}</kbd>
        </div>
      ))}
      <p>
        Tap a line or drag through line numbers to select a range. Use split view to select just the old or new
        side.
      </p>
    </div>
  );
}

const short = (s: string) => (/^[a-f0-9]{40,64}$/.test(s) ? s.slice(0, 8) : s);
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Could not save the review.');
function Source({ data, bridge, raw }: { data: ReaderData; bridge: Bridge; raw: () => void }) {
  const { report, thread, threadUrl } = data;
  const { analysis } = report;
  const sshCommand = `vibediff serve ${data.session} --ssh HOST --open`;
  const browserRequest = `$vibediff open ${data.session} in the T3 browser`;
  const again = `$vibediff review changes since ${data.session}`;
  const [error, fail] = useState('');
  async function open(url: string) {
    try {
      await bridge.open(url);
    } catch (err) {
      fail(errorText(err));
    }
  }
  return (
    <div class="source-info">
      <h2>{report.repo}</h2>
      <dl>
        <dt>Source</dt>
        <dd>
          {report.url ? (
            <button onClick={() => open(report.url!)}>
              {report.url}
              <ArrowUpRight />
            </button>
          ) : report.source === 'patch' ? (
            'Unified patch'
          ) : (
            'Local Git'
          )}
        </dd>
        <dt>Base</dt>
        <dd>
          <code>{report.base}</code>
        </dd>
        <dt>Head</dt>
        <dd>
          <code>{report.head}</code>
        </dd>
        <dt>Snapshot</dt>
        <dd>
          <code>{report.id}</code>
        </dd>
        <dt>Reviewer</dt>
        <dd>{report.generator}</dd>
        <dt>Analysis</dt>
        <dd>
          {analysis ? (
            <>
              sem {analysis.sem ?? 'unavailable'} · diffr {analysis.diffr ?? 'unavailable'}
              <br />
              {analysis.files} of {analysis.eligible} eligible files supplied
            </>
          ) : (
            'Line diff and name matching'
          )}
        </dd>
        <dt>Comments</dt>
        <dd>
          {threadUrl ? (
            <button onClick={() => open(threadUrl)}>
              {thread}
              <ArrowUpRight />
            </button>
          ) : (
            thread || (bridge.mode === 'file' ? 'This browser only' : 'Local review storage')
          )}
        </dd>
      </dl>
      {error && (
        <p class="warning" role="alert">
          {error}
        </p>
      )}
      <p>
        {thread
          ? 'Send to T3 starts a turn in the thread that invoked this review. It includes your question, selected patch lines and earlier replies. Nothing is posted to GitHub.'
          : 'Notes stay local. This Story has no connection to a T3 thread.'}
      </p>
      {bridge.mode === 't3' && (
        <p>
          Use Save progress to keep reviewed files, flags and resolutions between sessions. Comments are saved
          when submitted.
        </p>
      )}
      {data.session && (
        <section class="resume-elsewhere">
          <h3>Review since this pass</h3>
          <p>After the next edit, ask for a fresh Story. Unchanged files keep their saved progress.</p>
          <div>
            <code>{again}</code>
            <CopyText what="follow-up review request" text={again} />
          </div>
        </section>
      )}
      {bridge.mode === 't3' && thread && (
        <section class="resume-elsewhere">
          <h3>One-click comments in the T3 browser</h3>
          <p>
            T3 confirms each send in this card. Paste this request in the same thread to open the saved discussion
            in the browser pane. Send and Reply work there without a second prompt.
          </p>
          <div>
            <code>{browserRequest}</code>
            <CopyText what="T3 browser request" text={browserRequest} />
          </div>
        </section>
      )}
      {bridge.mode !== 'file' && (
        <section class="resume-elsewhere">
          <h3>Open on another computer</h3>
          <p>Run this on your computer with HOST replaced by the SSH alias of the review machine.</p>
          <div>
            <code>{sshCommand}</code>
            <CopyText what="SSH command" text={sshCommand} />
          </div>
        </section>
      )}
      <div class="modal-actions">
        <button class="secondary" onClick={raw}>
          <FileCode2 />
          View raw patch
        </button>
      </div>
    </div>
  );
}

export function Story({ data, bridge }: { data: ReaderData; bridge: Bridge }) {
  const { report, thread } = data;
  const { files } = report;
  const byId = useMemo(() => new Map(files.map(f => [f.id, f])), [files]);
  const revisions = useMemo(() => new Map(report.since?.files.map(f => [f.file, f])), [report]);
  const [changedOnly, filter] = useState(
    !!report.since?.files.some(f => f.status === 'Unchanged') &&
      report.since.files.some(f => f.status !== 'Unchanged')
  );
  const visibleFiles = changedOnly ? files.filter(f => revisions.get(f.id)?.status !== 'Unchanged') : files;
  const symbols = useMemo(() => {
    const byFile = new Map<string, SymbolMatch[]>();
    for (const symbol of report.impact?.symbols ?? []) {
      if (!byFile.has(symbol.file)) byFile.set(symbol.file, []);
      byFile.get(symbol.file)!.push(symbol);
    }
    return byFile;
  }, [report]);
  const totals = useMemo(
    () =>
      files.reduce(
        (a, f) => ({
          added: a.added + f.added,
          removed: a.removed + f.removed,
          tests: a.tests + f.tests.length,
        }),
        { added: 0, removed: 0, tests: 0 }
      ),
    [files]
  );
  const [progress, setProgress] = useState(data.progress);
  const saved = useRef(data.progress);
  const latest = useRef(progress);
  latest.current = progress;
  const [saving, setSaving] = useState(false);
  const [messages, setMessages] = useState(data.messages);
  const [panel, show] = useState<Panel>();
  const [batch, queue] = useState<{ id: string; comments: LocalDraft[] }>(() => ({
    id: messageId(),
    comments: [],
  }));
  const [submitting, submittingReview] = useState(false);
  const drafts = useMemo(() => {
    const byFile = new Map<string, Draft[]>();
    for (const d of batch.comments) {
      if (!byFile.has(d.range.file)) byFile.set(d.range.file, []);
      byFile.get(d.range.file)!.push(d);
    }
    return byFile;
  }, [batch]);
  const editDrafts = useCallback(() => show('drafts'), []);
  const full = batch.comments.length >= commentRules.batchSize;
  const stage = useCallback(
    (draft: Draft, open: boolean) => {
      if (full)
        throw new Error(
          'Submit or remove a draft before adding more. A review holds ' + commentRules.batchSize + ' comments.'
        );
      queue(current => ({ id: messageId(), comments: [...current.comments, { ...draft, key: messageId() }] }));
      if (open) show('drafts');
    },
    [full]
  );
  const [target, setTarget] = useState<Target>();
  const [active, read] = useState('top');
  const [outline, toc] = useState(false);
  const [notice, notify] = useState('');
  const [error, warn] = useState('');
  function requestTest(draft: Draft) {
    try {
      stage(draft, true);
    } catch (err) {
      show(undefined);
      warn(errorText(err));
    }
  }
  const [saveError, saveFailed] = useState('');
  const [connectionError, disconnected] = useState('');
  const paper = useRef<HTMLElement>(null);
  const saves = useRef(Promise.resolve());
  const topics = useMemo(() => group(messages), [messages]);
  const topicsByFile = useMemo(() => {
    const index = new Map<string, typeof topics>();
    for (const topic of topics) {
      const { file } = topic.range;
      if (!index.has(file)) index.set(file, []);
      index.get(file)!.push(topic);
    }
    return index;
  }, [topics]);
  const { viewed, flagged, resolved } = progress;
  const openNotes = topics.filter(t => !resolved.includes(t.root)).length + flagged.length;
  const first = visibleFiles.find(f => !viewed.includes(f.id));
  const dirty = progress !== saved.current;
  const waiting = messages.some(pending);

  function jump(t: Target) {
    if (revisions.get(t.file)?.status === 'Unchanged') filter(false);
    toc(false);
    show(undefined);
    read(t.file);
    setTarget(t);
  }
  function goTop() {
    toc(false);
    setTarget(undefined);
    paper.current!.scrollTop = 0;
    read('top');
  }
  useLayoutEffect(() => {
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      const el = paper.current!.querySelector<HTMLElement>('[data-change="' + target.file + '"]');
      const anchor = target.root
        ? '[data-discussion="' + target.root + '"]'
        : target.action === 'ask'
          ? '.composer'
          : target.range
            ? '[data-row="' + target.range.start + '"].selected'
            : '';
      const row = anchor ? el?.querySelector<HTMLElement>(anchor) : null;
      if (row && target.action !== 'ask') row.querySelector('button')?.focus({ preventScroll: true });
      (row ?? el)?.scrollIntoView({ block: row ? 'center' : 'start', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  function scroll() {
    const page = paper.current!;
    if (page.scrollTop <= 0 || !visibleFiles.length) return read('top');
    const top = page.getBoundingClientRect().top;
    const visible = [...page.querySelectorAll<HTMLElement>('[data-change]')].filter(
      el => el.getClientRects().length && el.getBoundingClientRect().top < top + 135
    );
    const bottom = page.scrollTop + page.clientHeight >= page.scrollHeight - 2;
    read(bottom ? visibleFiles.at(-1)!.id : (visible.at(-1)?.dataset.change ?? 'top'));
  }
  function save(next: Progress) {
    setSaving(true);
    const queued = saves.current.then(async () => {
      try {
        const result = await bridge.save(next, saved.current);
        // A newer toggle may already be queued. It was made relative to
        // this view's last submission, before the other view's changes.
        saved.current = next;
        if (result?.progress && latest.current === next) {
          saved.current = result.progress;
          setProgress(result.progress);
        }
        saveFailed('');
        if (bridge.mode === 't3') notify('Review progress saved');
      } catch (err) {
        saveFailed(errorText(err));
      } finally {
        if (saves.current === queued) setSaving(false);
      }
    });
    saves.current = queued;
  }
  const toggle = useCallback((list: keyof Progress, id: string) => {
    setProgress(current => {
      const previous = current[list];
      return { ...current, [list]: previous.includes(id) ? previous.filter(x => x !== id) : [...previous, id] };
    });
  }, []);
  // The MCP host asks for consent on writes, so save progress there only on request.
  useLayoutEffect(() => {
    if (bridge.mode !== 't3' && dirty) save(progress);
  }, [progress]);
  const resolve = useCallback((id: string) => toggle('resolved', id), [toggle]);
  const send = useCallback(
    async (q: Question) => {
      const exchange = await bridge.comment(q);
      setMessages(current => (current.some(m => m.id === exchange.id) ? current : [...current, exchange]));
      disconnected('');
    },
    [bridge]
  );
  async function submitReview() {
    if (submitting) return;
    submittingReview(true);
    try {
      const entries = await bridge.batch({
        id: batch.id,
        comments: batch.comments.map(({ key: _key, ...draft }) => draft),
      });
      setMessages(current => [...current, ...entries.filter(e => !current.some(m => m.id === e.id))]);
      disconnected('');
      queue({ id: messageId(), comments: [] });
      const first = entries[0];
      jump({ file: first.range.file, range: first.range, root: first.root });
      notify(thread ? 'Review sent to ' + thread : 'Review notes saved');
    } finally {
      submittingReview(false);
    }
  }
  async function refresh() {
    try {
      const base = saved.current;
      const state = await bridge.state();
      if (
        latest.current === base &&
        saved.current === base &&
        JSON.stringify(base) !== JSON.stringify(state.progress)
      ) {
        saved.current = state.progress;
        setProgress(state.progress);
      }
      setMessages(current => {
        const all = new Map(current.map(m => [m.id, m]));
        let changed = false;
        for (const entry of state.messages) {
          const previous = all.get(entry.id);
          if (
            previous &&
            (pending(entry) || (previous.answer === entry.answer && previous.error === entry.error))
          )
            continue;
          all.set(entry.id, entry);
          changed = true;
        }
        return changed ? [...all.values()].sort((a, b) => a.at - b.at) : current;
      });
      disconnected('');
    } catch (err) {
      disconnected('Could not refresh replies. ' + errorText(err));
    }
  }
  useEffect(() => {
    if (!waiting || connectionError) return;
    // Schedule after the previous read completes, even when the reply is
    // unchanged and the expanded diffs can keep their rendered state.
    let stopped = false;
    async function poll() {
      await refresh();
      if (!stopped) timer = window.setTimeout(poll, 1500);
    }
    let timer = window.setTimeout(poll, 1500);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [waiting, connectionError]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(''), 2200);
    return () => clearTimeout(timer);
  }, [notice]);
  // Dialog dismissal and the next shortcut can occur in the same frame.
  useLayoutEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (
        panel ||
        e.defaultPrevented ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.isComposing ||
        (e.target as HTMLElement)?.closest?.('input, textarea, select, [contenteditable]')
      )
        return;
      const k = e.key.toLowerCase();
      if (k === 'j' || k === 'k') {
        const i = visibleFiles.findIndex(f => f.id === active) + (k === 'j' ? 1 : -1);
        if (i < 0) goTop();
        else if (i < visibleFiles.length) jump({ file: visibleFiles[i].id });
      } else if ((k === 'f' || k === 'v') && !e.repeat && visibleFiles.length)
        toggle(k === 'f' ? 'flagged' : 'viewed', active === 'top' ? visibleFiles[0].id : active);
      else if (k === 'n') show('notes');
      else if (k === '?') show('keys');
      else if (k === '/' || k === 't') show('tests');
      else if (k === 'escape') toc(false);
      else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  function meter() {
    return (
      <div class="progress">
        <div>
          <span>Reviewed</span>
          <b>
            {viewed.length} / {files.length}
          </b>
        </div>
        <div class="progress-track">
          <span style={{ width: (files.length ? viewed.length / files.length : 1) * 100 + '%' }} />
        </div>
      </div>
    );
  }
  function status(id: string) {
    return flagged.includes(id) ? (
      <Flag size={15} class="warning" />
    ) : viewed.includes(id) ? (
      <CircleCheck class="positive" size={15} />
    ) : (
      <Circle class="faint" size={15} />
    );
  }
  function chapter(file: File, i: number) {
    const seen = viewed.includes(file.id);
    const flag = flagged.includes(file.id);
    const revision = revisions.get(file.id);
    const functions = symbols.get(file.id);
    return (
      <section class="chapter" key={file.id} hidden={changedOnly && revision?.status === 'Unchanged'}>
        <span class="chapter-number">{String(i + 1).padStart(2, '0')}</span>
        <article class="change" data-change={file.id}>
          <div class="file-category">
            <span class={'category ' + file.kind.toLowerCase().split(' ')[0]}>{file.kind}</span>
            {file.status !== 'Modified' && <span>{file.status}</span>}
            {file.mode && <code>{file.mode}</code>}
            {!!file.structure?.tags.length && <span>diffr · {file.structure.tags.join(' · ')}</span>}
            {file.structure?.fallback && <span>Line diff</span>}
            {revision && (
              <span class={'revision ' + revision.status}>
                {revision.status === 'New' ? 'New this pass' : revision.status}
                {revision.rows.length > 0 && ' · ' + revision.rows.length + ' highlighted'}
                {revision.wholeFile && ' · Large revision, review the whole file'}
              </span>
            )}
            {!!revision?.removed && <span>{revision.removed} prior patch lines removed</span>}
          </div>
          <h2>{file.title}</h2>
          {file.previous && (
            <p class="provenance">
              <code>
                {file.previous} → {file.path}
              </code>
            </p>
          )}
          <div class="explanation">
            {file.summary && <p>{file.summary}</p>}
            {file.rationale && (
              <p>
                <strong>Why this approach</strong> {file.rationale}
              </p>
            )}
            {file.tradeoff && (
              <p>
                <strong>Trade-off</strong> {file.tradeoff}
              </p>
            )}
            {!!file.findings.length && (
              <div class="evidence">
                {file.findings.map((f, j) => (
                  <button key={j} onClick={() => show(f)}>
                    <CircleAlert />
                    {f.title}
                    <span>{lineLabel(f.side, f.line)}</span>
                  </button>
                ))}
              </div>
            )}
            <TestNames file={file} tests={file.tests} jump={jump} />
          </div>
          {report.scenarios
            ?.filter(s => s.file === file.id)
            .map((scenario, index) => (
              <Behavior
                key={index}
                {...{ report, scenario, jump }}
                session={data.session}
                request={requestTest}
              />
            ))}
          <Entities {...{ report, file, jump }} />
          {!!functions?.length && (
            <div class="symbol-links">
              <GitFork size={15} /> Explore callers
              {functions.map((symbol, i) => (
                <button
                  key={i}
                  onClick={() => show(symbol)}
                  aria-label={'Explore callers of ' + (symbol.qualified ?? symbol.name)}
                >
                  <code>{symbol.qualified ?? symbol.name}()</code> <span>{symbol.references.length}</span>
                  {symbol.references.some(r => r.via) && <FlaskConical size={13} aria-label="Test path" />}
                  <ArrowUpRight />
                </button>
              ))}
            </div>
          )}
          <DiscussionDiff
            file={file}
            defer={totals.added + totals.removed > 1200}
            thread={thread}
            target={target?.file === file.id ? target : undefined}
            topics={topicsByFile.get(file.id)}
            resolved={resolved}
            resolve={resolve}
            send={send}
            finding={show}
            drafts={drafts.get(file.id)}
            stage={stage}
            editDrafts={editDrafts}
            symbols={functions}
            inspect={show}
            revised={revision?.rows}
          />
          <div class="review-actions">
            <button class="plain-btn" aria-pressed={flag} onClick={() => toggle('flagged', file.id)}>
              <Flag />
              {flag ? 'Flagged' : 'Flag for later'}
            </button>
            <button class="plain-btn" aria-pressed={seen} onClick={() => toggle('viewed', file.id)}>
              {seen ? <SquareCheck /> : <Square />}
              {seen ? 'Reviewed' : 'Mark reviewed'}
            </button>
          </div>
        </article>
      </section>
    );
  }

  function notes() {
    const summary = [
      report.title,
      report.id,
      ...flagged.map(id => 'Flagged · ' + byId.get(id)!.path),
      ...topics.map(t => {
        const file = byId.get(t.range.file)!;
        return [
          file.path + ' · ' + label(file.rows, t.range) + (resolved.includes(t.root) ? ' · resolved' : ''),
          quote(file.rows, t.range),
          ...t.entries.map(m => 'You · ' + m.question + (m.answer ? '\nT3 · ' + m.answer : '')),
        ].join('\n');
      }),
    ].join('\n\n');
    return (
      <section class="notes">
        <div class="note-summary">
          <h2>{openNotes} open</h2>
          {bridge.mode !== 'file' && (
            <button class="icon-btn" aria-label="Refresh discussions" onClick={refresh}>
              <RefreshCw />
            </button>
          )}
          {(!!topics.length || !!flagged.length) && <CopyText what="review notes" text={summary} />}
        </div>
        {!topics.length && !flagged.length && !data.detached?.length && (
          <div class="empty-notes">
            <MessagesSquare />
            <h3>No review notes yet</h3>
            <p>
              Select a line to {thread ? 'ask the invoking T3 thread a question' : 'save a local note'}, or flag a
              file for later.
            </p>
          </div>
        )}
        {flagged.map(id => (
          <button class="note-row" key={id} onClick={() => jump({ file: id })}>
            <Flag size={15} />
            {byId.get(id)!.path}
            <ArrowUpRight />
          </button>
        ))}
        {topics.map(({ root, range, entries }) => {
          const file = byId.get(range.file)!;
          const last = entries.at(-1)!;
          return (
            <button class="note-row" key={root} onClick={() => jump({ root, range, file: file.id })}>
              {resolved.includes(root) ? <Check class="positive" /> : <MessagesSquare />}
              <span>
                <code>
                  {file.path} · {label(file.rows, range)}
                </code>
                <b>{entries[0].question}</b>
                <span>
                  {resolved.includes(root)
                    ? 'Resolved'
                    : last.error
                      ? 'Check T3'
                      : pending(last)
                        ? 'Waiting for reply'
                        : last.answer || 'Local note'}
                </span>
              </span>
              <ArrowUpRight />
            </button>
          );
        })}
        <EarlierNotes detached={data.detached} />
      </section>
    );
  }

  const title = !panel
    ? ''
    : typeof panel === 'string'
      ? names[panel]
      : 'definition' in panel
        ? 'Explore callers'
        : 'Review finding';
  return (
    <div class="workspace product">
      <header class="global">
        <div class="story-bar">
          <button class="brand" onClick={goTop} aria-label="VibeDiff overview">
            <svg aria-hidden="true" viewBox="0 0 28 28" width="25" height="25">
              <rect width="28" height="28" rx="7" fill="#3457ef" />
              <path d="M5 6.8h4.9L15 18l-2.5 5.1Z M18.3 6.8H23l-7.5 16.3h-4.7Z" fill="white" />
              <path d="m13 7 3.8-.1-2.1 5L13 8.3Z" fill="#9ab6ff" />
            </svg>
            <span>vibediff</span>
          </button>
          <button
            class="context-btn"
            aria-label="Source and connection"
            title={thread || 'Source and connection'}
            onClick={() => show('source')}
          >
            {thread ? <MessagesSquare /> : <Notebook />}
            <span>{thread ? 'T3 · ' + thread : 'Local notes'}</span>
            <ChevronDown />
          </button>
          <div class="spacer" />
          {dirty && (bridge.mode === 't3' || !saving) && (
            <button
              class="primary save-progress"
              aria-label="Save progress"
              disabled={saving}
              title="Save progress"
              onClick={() => save(progress)}
            >
              <Save />
              <span>Save progress</span>
            </button>
          )}
          <button
            class="plain-btn"
            title="Search tests (/)"
            aria-label="Search tests"
            onClick={() => show('tests')}
          >
            <FlaskConical />
            <span>Tests</span>
            <b>{totals.tests}</b>
          </button>
          <button
            class="plain-btn"
            title="Review notes (N)"
            aria-label="Review notes"
            onClick={() => show('notes')}
          >
            <MessagesSquare />
            <span>Notes</span>
            <b>{openNotes}</b>
          </button>
          <button class="icon-btn keyboard" aria-label="Keyboard shortcuts" onClick={() => show('keys')}>
            <Keyboard />
          </button>
          {bridge.expand && (
            <button
              class="icon-btn"
              aria-label="Toggle fullscreen"
              onClick={() => bridge.expand!().catch(e => warn(errorText(e)))}
            >
              <Maximize2 />
              <Minimize2 />
            </button>
          )}
        </div>
        {batch.comments.length > 0 && (
          <div class="draft-bar">
            <b>
              {batch.comments.length} {batch.comments.length === 1 ? 'draft' : 'drafts'}
            </b>
            <span>Unsent · kept in this view</span>
            <button class="primary" onClick={editDrafts}>
              Review drafts <ChevronRight />
            </button>
          </div>
        )}
        {bridge.volatile && (
          <div class="notice">Storage unavailable. Notes and progress last until this view closes.</div>
        )}
        {connectionError && (
          <div class="notice" role="alert">
            {connectionError}
            <button class="plain-btn" onClick={refresh}>
              Reconnect
            </button>
          </div>
        )}
        {(saveError || error) && (
          <div class="notice" role="alert">
            {saveError || error}
            <button class="icon-btn" aria-label="Dismiss" onClick={() => (saveError ? saveFailed('') : warn(''))}>
              <X />
            </button>
          </div>
        )}
      </header>
      <main class="story">
        <button class="story-mobile" aria-expanded={outline} onClick={() => toc(!outline)}>
          <ListTree />
          <strong>{byId.get(active)?.title || 'Walkthrough'}</strong>
          <span>
            {viewed.length} / {files.length} reviewed
          </span>
          <ChevronDown />
        </button>
        <aside class={'toc' + (outline ? ' is-open' : '')}>
          <div class="toc-body">
            <div class="eyebrow">Walkthrough</div>
            <button class="toc-link" onClick={goTop} aria-current={active === 'top' ? 'true' : undefined}>
              <BookOpen size={16} />
              Overview
            </button>
            {Object.entries(headings).map(([kind, name]) => {
              const list = visibleFiles.filter(file => file.kind === kind);
              return (
                list.length > 0 && (
                  <section key={kind}>
                    <h3>{name}</h3>
                    {list.map(file => (
                      <button
                        class="toc-link"
                        key={file.id}
                        title={file.path}
                        onClick={() => jump({ file: file.id })}
                        aria-current={active === file.id ? 'true' : undefined}
                      >
                        {status(file.id)}
                        <span>{file.title}</span>
                        {!!file.findings.length && <CircleAlert size={14} class="warning" />}
                      </button>
                    ))}
                  </section>
                )
              );
            })}
          </div>
          <div class="toc-end">
            {meter()}
            <button class="plain-btn" onClick={() => show('notes')}>
              Review notes
              <ArrowUpRight />
            </button>
          </div>
        </aside>
        <section class="reader" data-page ref={paper} onScroll={scroll} onClick={() => toc(false)}>
          <div class="paper">
            <div class="story-intro">
              <div class="story-meta">
                <button title="Review source" onClick={() => show('source')}>
                  {report.url ? <GitPullRequest size={15} /> : <GitBranch size={15} />}
                  {report.repo}
                  {report.url ? ' #' + report.url.split('/').pop() : ''}
                </button>
                <span>
                  {short(report.base)} → {short(report.head)}
                </span>
                <span class="dot" />
                {files.length} {files.length === 1 ? 'file' : 'files'}
                <Stats item={totals} />
                <button class="meta-link" onClick={() => show('raw')}>
                  Raw patch
                </button>
              </div>
              <h1>{report.title}</h1>
              <p class="lead">{report.overview}</p>
              <div class="credit">
                {report.generator}
                {report.analyzed && ' · ' + totals.tests + ' changed ' + (totals.tests === 1 ? 'test' : 'tests')}
              </div>
              <LastPass
                {...{ report, jump }}
                filter={changedOnly}
                toggle={() => {
                  filter(!changedOnly);
                  goTop();
                }}
                detached={data.detached?.length ?? 0}
                notes={() => show('notes')}
              />
              <Intent {...{ report, jump }} />
              {report.warnings.map((warning, i) => (
                <div class="capture-warning" key={i}>
                  <CircleAlert size={15} />
                  {warning}
                </div>
              ))}
              {report.findings.map((note, i) => (
                <button class="risk-link" key={i} onClick={() => show(note)}>
                  <CircleAlert size={17} />
                  <span>
                    <strong>{note.title}</strong>
                    <span>{note.missingTest ? 'Missing test · ' + note.missingTest : note.explanation}</span>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
              <Architecture report={report} jump={jump} />
            </div>
            {!files.length && <p class="no-match">No changes remain in this comparison.</p>}
            {files.length > 0 && !visibleFiles.length && (
              <p class="no-match">All files are unchanged since the last pass.</p>
            )}
            {files.map(chapter)}
            <div class="end-story">
              {meter()}
              <button class="secondary" onClick={goTop}>
                <ArrowUp />
                Back to top
              </button>
              <button class="primary" onClick={() => (first ? jump({ file: first.id }) : show('notes'))}>
                {first ? 'First unreviewed' : 'Review notes'}
                <ArrowUpRight />
              </button>
            </div>
          </div>
        </section>
      </main>
      {panel && (
        <Dialog
          key={title}
          name={title}
          close={() => {
            if (!submitting) show(undefined);
          }}
        >
          {panel === 'keys' ? (
            <Shortcuts />
          ) : panel === 'drafts' ? (
            <ReviewDrafts
              drafts={batch.comments}
              report={report}
              thread={thread}
              busy={submitting}
              change={comments => queue({ id: messageId(), comments })}
              send={submitReview}
              close={() => show(undefined)}
            />
          ) : panel === 'source' ? (
            <Source data={data} bridge={bridge} raw={() => show('raw')} />
          ) : panel === 'notes' ? (
            notes()
          ) : panel === 'tests' ? (
            <TestSearch report={report} jump={jump} inspect={show} />
          ) : panel === 'raw' ? (
            <div class="raw">
              <CopyText what="raw patch" text={report.raw} />
              <pre>{report.raw}</pre>
            </div>
          ) : 'definition' in panel ? (
            <Callers report={report} symbol={panel} jump={jump} />
          ) : (
            <Finding report={report} note={panel} jump={jump} connected={!!thread} request={requestTest} />
          )}
        </Dialog>
      )}
      {notice && (
        <div class="toast" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
