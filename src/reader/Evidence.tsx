import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  ArrowUpRight,
  Boxes,
  Check,
  CircleAlert,
  Code2,
  Copy,
  FlaskConical,
  Network,
  PencilLine,
  Search,
  Workflow,
} from 'lucide-preact';
import type { Draft, Report } from '../engine/session';
import { lineLabel } from '../selection';
import type { Target } from './Discussions';

type Find = Report['findings'][number];
type File = Report['files'][number];
type Jump = (target: Target) => void;

export function CopyText({ text, what }: { text: string; what: string }) {
  const [status, set] = useState<'copied' | 'manual'>();
  const area = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (status === 'manual') area.current?.select();
    if (status === 'copied') {
      const timer = window.setTimeout(() => set(undefined), 1600);
      return () => clearTimeout(timer);
    }
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      set('copied');
    } catch {
      set('manual');
    }
  }
  return (
    <div class="copy-text">
      <button class="icon-btn" title={'Copy ' + what} aria-label={'Copy ' + what} onClick={copy}>
        {status === 'copied' ? <Check /> : <Copy />}
      </button>
      {status === 'manual' && (
        <label>
          Press Ctrl / ⌘ + C
          <textarea ref={area} readOnly class="manual-copy" rows={2} onBlur={() => set(undefined)} value={text} />
        </label>
      )}
    </div>
  );
}

export function Architecture({ report, jump }: { report: Report; jump: Jump }) {
  const [index, select] = useState(0);
  const [code, source] = useState(false);
  const { modules, diagrams } = report;
  if (!modules.length && !diagrams.length) return null;
  const diagram = diagrams[index];
  return (
    <section class="architecture">
      <div class="arch-tabs">
        {[...diagrams.map(d => d.title), ...(modules.length ? ['Module depth'] : [])].map((name, i) => (
          <button
            key={name}
            aria-pressed={index === i}
            onClick={() => {
              select(i);
              source(false);
            }}
          >
            {name === 'Module depth' ? <Boxes /> : name === 'Call trace' ? <Workflow /> : <Network />}
            {name}
          </button>
        ))}
        {diagram?.image && (
          <button
            class="source-btn"
            title="Mermaid source"
            aria-label="Mermaid source"
            aria-pressed={code}
            onClick={() => source(!code)}
          >
            <Code2 />
          </button>
        )}
      </div>
      {diagram ? (
        code || !diagram.image ? (
          <pre class="diagram-source">{diagram.source}</pre>
        ) : (
          <>
            <div class="mermaid-view">
              <img src={diagram.image} alt={diagram.title} />
            </div>
            <div class="diagram-caption">
              {diagram.title === 'Static calls' && <span>sem · inferred links between changed functions</span>}
              {diagram.files.map(id => (
                <button class="plain-btn" key={id} onClick={() => jump({ file: id })}>
                  {modules.find(m => m.file === id)?.name ?? report.files.find(f => f.id === id)?.path}
                  <ArrowUpRight />
                </button>
              ))}
            </div>
          </>
        )
      ) : (
        <div class="depth-list">
          {modules.map(m => (
            <button key={m.file} onClick={() => jump({ file: m.file })}>
              <span class={'depth ' + m.depth}>{m.depth}</span>
              <span>
                <strong>{m.name}</strong>
                <code>{m.api}</code>
                <span>{m.why}</span>
              </span>
              <ArrowUpRight size={15} />
            </button>
          ))}
        </div>
      )}
    </section>
  );
}

type Case = File['tests'][number];
export function TestNames({
  file,
  tests,
  jump,
  paths = false,
}: {
  file: File;
  tests: Case[];
  jump: Jump;
  paths?: boolean;
}) {
  if (!tests.length) return null;
  return (
    <section class="named-tests" aria-label={(paths ? 'Search results in ' : 'Tests in ') + file.path}>
      {paths && <h3>{file.path}</h3>}
      {tests.map(t => (
        <div class="test-case" key={t.side + t.declaration + t.name}>
          <button
            class="test-anchor"
            onClick={() =>
              jump({
                file: file.id,
                range: {
                  file: file.id,
                  start: t.start,
                  end: t.end,
                  side: t.side,
                },
              })
            }
          >
            <FlaskConical size={16} />
            <span>
              <code>{t.name}</code>
              {t.motivation && <span>{t.motivation}</span>}
              <small>
                {t.status} · {lineLabel(t.side, t.declaration)}
                {file.rows[t.start][t.side] !== t.declaration ? ' · Go to changed lines' : ''}{' '}
                <ArrowUpRight size={12} />
              </small>
            </span>
          </button>
          <CopyText what={'test name ' + t.name} text={t.name} />
        </div>
      ))}
    </section>
  );
}
export function TestSearch({
  report,
  jump,
  inspect,
}: {
  report: Report;
  jump: Jump;
  inspect: (f: Find) => void;
}) {
  const [query, set] = useState('');
  const needle = query.trim().toLowerCase();
  const groups = report.files
    .map(file => ({
      file,
      tests: file.tests.filter(t =>
        [t.name, file.path, t.motivation].some(value => value.toLowerCase().includes(needle))
      ),
    }))
    .filter(g => g.tests.length);
  const gaps = report.findings.filter(f => f.missingTest && f.missingTest.toLowerCase().includes(needle));
  const search = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    requestAnimationFrame(() => search.current?.focus());
  }, []);
  return (
    <div class="test-search">
      <label class="filter-input">
        <Search size={16} />
        <input
          ref={search}
          value={query}
          aria-label="Search tests"
          onInput={e => set(e.currentTarget.value)}
          placeholder="Test name, file or behavior…"
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.isComposing) {
              e.preventDefault(); // Closing the dialog restores focus before the browser synthesizes a click.
              const { file, tests } = groups[0] ?? {};
              if (file) {
                const { start, end, side } = tests[0];
                jump({ file: file.id, range: { file: file.id, start, end, side } });
              }
            }
          }}
        />
      </label>
      <p class="provenance">Names come from the source. This inventory doesn’t indicate whether tests passed.</p>
      {!groups.length && (
        <p class="no-match">{needle ? 'No matching tests.' : 'No changed test declarations were identified.'}</p>
      )}
      {groups.map(({ file, tests }) => (
        <TestNames key={file.id} file={file} tests={tests} jump={jump} paths />
      ))}
      {gaps.map((f, i) => (
        <button class="risk-link" key={i} onClick={() => inspect(f)}>
          <CircleAlert size={16} />
          <span>
            <strong>Missing test</strong>
            <span>{f.missingTest}</span>
          </span>
          <ArrowUpRight size={15} />
        </button>
      ))}
    </div>
  );
}

export function TestRequest({
  item,
  range,
  request,
}: {
  item: Find | Report['scenarios'][number];
  range: Draft['range'];
  request: (draft: Draft) => void;
}) {
  function compose() {
    // Leave room for the expected assertion even with two 16 KiB probe results.
    const clip = (value: string, limit: number) =>
      value.length <= limit ? value : value.slice(0, limit / 2) + ' … [excerpt] … ' + value.slice(-limit / 2);
    const lines = ['Write a regression test for “' + clip(item.title, 300) + '”.'];
    if ('input' in item) {
      const outputs = item.observation ?? item;
      const source = item.observation ? 'Observed' : 'Predicted';
      lines.push(
        'Input — ' + clip(item.input, 1200),
        source + ' before — ' + clip(outputs.before, 1200),
        source + ' after — ' + clip(outputs.after, 1200)
      );
    }
    lines.push(
      clip(item.missingTest, 3600),
      'Run the test and report what it proves. Leave production code unchanged.'
    );
    request({ kind: 'Write test', question: lines.join('\n'), range });
  }
  return (
    <button class="plain-btn" onClick={compose}>
      <PencilLine />
      Write regression test
    </button>
  );
}

export function anchor(report: Report, point: Pick<Find, 'file' | 'line' | 'side'>) {
  const file = report.files.find(f => f.id === point.file)!;
  const row = file.rows.findIndex(r => r[point.side] === point.line);
  return { file, range: { file: file.id, start: row, end: row, side: point.side } };
}

export function Finding({
  report,
  note,
  jump,
  connected,
  request,
}: {
  report: Report;
  note: Find;
  jump: Jump;
  connected: boolean;
  request: (draft: Draft) => void;
}) {
  const { file, range } = anchor(report, note);
  const at = lineLabel(note.side, note.line);
  return (
    <div class="risk-detail">
      <div class="eyebrow warning">
        <CircleAlert size={15} />
        Review finding
      </div>
      <h2>{note.title}</h2>
      <p>{note.explanation}</p>
      <button class="anchor" onClick={() => jump({ file: file.id, range })}>
        <span>
          {file.path} · {at} <ArrowUpRight size={14} />
        </span>
        <code>{file.rows[range.start].text}</code>
      </button>
      {note.missingTest && (
        <>
          <h3>Missing test</h3>
          <p>{note.missingTest}</p>
          <TestRequest item={note} {...{ range, request }} />
        </>
      )}
      <h3>Suggested change</h3>
      <p>{note.suggestion}</p>
      <div class="modal-actions">
        <button class="secondary" onClick={() => jump({ file: file.id, range })}>
          View diff
        </button>
        <button class="primary" onClick={() => jump({ file: file.id, range, action: 'ask' })}>
          {connected ? 'Ask T3' : 'Add note'} on {at}
          <ArrowUpRight />
        </button>
      </div>
    </div>
  );
}
