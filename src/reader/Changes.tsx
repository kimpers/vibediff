import { useState } from 'preact/hooks';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FlaskConical,
  GitCompareArrows,
  GitFork,
  History,
  ListChecks,
} from 'lucide-preact';
import type { Draft, ReaderData, Report } from '../engine/session';
import type { Target } from './Discussions';
import { lineLabel } from '../selection';
import { anchor, CopyText, TestRequest } from './Evidence';

type Position = { file: string; line: number; side: 'new' | 'old' };
type Reader = { report: Report; jump: (target: Target) => void };
type Case = Report['scenarios'][number];
export type SymbolMatch = NonNullable<Report['impact']>['symbols'][number];

export function Entities({ report, file, jump }: Reader & { file: Report['files'][number] }) {
  const entities = file.entities?.filter(e => e.kind !== 'test' || !file.tests.some(t => t.name === e.name));
  if (!entities?.length) return null;
  const preview = entities.find(e => e.previous || e.from) ?? entities[0];
  const name = (e: typeof preview) => (e.previous ? e.previous + ' → ' : '') + (e.qualified ?? e.name);
  return (
    <details class="entities">
      <summary>
        {entities.length === 1 ? '1 changed symbol' : entities.length + ' changed symbols'} ·{' '}
        <code>{name(preview)}</code>
        {entities.length > 1 && ' …'}
      </summary>
      <p>sem matched these declarations to edited lines. Similar structure can still hide a behavior change.</p>
      {entities.map((e, i) => (
        <button
          key={i}
          onClick={() => jump({ file: file.id, range: anchor(report, { file: file.id, ...e }).range })}
        >
          <span>
            {e.change} {e.kind}
          </span>
          <code>
            {name(e)}
            {e.from && ' from ' + e.from}
            {e.structureUnchanged && ' · structure unchanged'}
          </code>
          <span>
            {lineLabel(e.side, e.line)} <ArrowUpRight size={13} />
          </span>
        </button>
      ))}
    </details>
  );
}

function Links({
  report,
  jump,
  points,
  assertions,
}: Reader & {
  points: Position[];
  assertions?: Case['assertions'];
}) {
  return (
    <div class="source-links">
      {[...points, ...(assertions ?? [])].map((point, i) => {
        const { file, range } = anchor(report, point);
        const name = 'name' in point ? String(point.name) : undefined;
        return (
          <button key={i} onClick={() => jump({ file: point.file, range })} title={file.rows[range.start].text}>
            {name ? <FlaskConical /> : <FileCode2 />}
            <span>
              {name ?? file.path} · {lineLabel(point.side, point.line)}
            </span>
            <ArrowUpRight />
          </button>
        );
      })}
      {assertions?.length === 0 && <span>No linked assertion</span>}
    </div>
  );
}

function Outputs({ before, after }: Pick<Case, 'before' | 'after'>) {
  // Keep small output changes visible even when they are buried in JSON.
  const a = Array.from(before),
    b = Array.from(after);
  const length = Math.min(a.length, b.length);
  let start = 0,
    end = 0;
  while (start < length && a[start] === b[start]) start++;
  while (end < length - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  function highlight(chars: string[]) {
    if (before === after || start + end < length / 2) return chars.join('');
    return (
      <>
        {chars.slice(0, start).join('')}
        <mark>{chars.slice(start, chars.length - end).join('')}</mark>
        {chars.slice(chars.length - end).join('')}
      </>
    );
  }
  return (
    <div class="outputs">
      <div>
        <small>Before</small>
        <code>{highlight(a)}</code>
      </div>
      <div>
        <small>After</small>
        <code>{highlight(b)}</code>
      </div>
    </div>
  );
}

export function Behavior({
  report,
  scenario,
  jump,
  session,
  request,
}: Reader & {
  scenario: Case;
  session: string;
  request: (draft: Draft) => void;
}) {
  const { observation, title, input, before, after, missingTest } = scenario;
  const number = report.scenarios.indexOf(scenario) + 1;
  const different = observation && (observation.before !== before || observation.after !== after);
  const command = 'vibediff verify ' + session + ' --scenario ' + number + ' -- PROGRAM';
  return (
    <section class="scenario" aria-label={'Behavior · ' + title}>
      <div class="scenario-header">
        <GitCompareArrows size={16} />
        <h3>{title}</h3>
        <span class={'verdict' + (observation ? ' measured' : '')}>
          {observation ? 'Observed · local run' : 'Predicted · not run'}
        </span>
      </div>
      <p class="scenario-input">{input}</p>
      <Outputs {...(observation ?? scenario)} />
      {observation && (
        <details class="probe">
          <summary>
            {different ? 'Output differs from prediction' : 'Output matches prediction'} · Show prediction
          </summary>
          <Outputs before={before} after={after} />
          <p>
            Recorded by {observation.runner} on {new Date(observation.at).toLocaleString()}. This shows runner
            output, not a test verdict.
          </p>
        </details>
      )}
      <Links {...{ report, jump }} points={[scenario]} assertions={scenario.assertions} />
      {missingTest && (
        <div class="coverage-gap">
          <p>
            <strong>Missing test</strong> {missingTest}
          </p>
          <TestRequest item={scenario} range={anchor(report, scenario).range} request={request} />
        </div>
      )}
      {session && (
        <details class="probe">
          <summary>Verify scenario {number} locally</summary>
          <p>
            Run on the harness with a trusted program. It receives the patch, side and input on stdin. Reopen this
            Story to see its output.
          </p>
          <div>
            <code>{command}</code>
            <CopyText text={command} what={'verification command ' + number} />
          </div>
        </details>
      )}
    </section>
  );
}

export function Intent({ report, jump }: Reader) {
  const [open, set] = useState(false);
  const items = report.intent ?? [];
  if (!items.length && !report.goals?.length) return null;
  const n = (kind: string) => items.filter(item => item.kind === kind).length;
  const counts = [
    n('Requested') && n('Requested') + ' requested',
    n('Assumption') && n('Assumption') + (n('Assumption') === 1 ? ' assumption' : ' assumptions'),
    n('Unexpected') && n('Unexpected') + ' unexpected',
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <section class="decisions">
      <button class="decision-heading" onClick={() => set(!open)} aria-expanded={open}>
        <ListChecks />
        <strong>Intent vs. implementation</strong>
        <span>{counts || 'Awaiting review'}</span>
        {open ? <ChevronDown /> : <ChevronRight />}
      </button>
      {open && (
        <div class="intent-rows">
          {!items.length && report.goals?.map(goal => <div key={goal}>{goal} · Unassessed</div>)}
          {!n('Requested') && items.length > 0 && (
            <p class="quiet">No explicit requirements were supplied for this review.</p>
          )}
          {items.map((item, i) => (
            <div class="intent-row" key={i}>
              <div class="tags">
                <span>{item.kind}</span>
                <span class={'verdict ' + (item.status === 'Met' ? 'measured' : 'attention')}>{item.status}</span>
              </div>
              <h3>{item.goal}</h3>
              <p>{item.explanation}</p>
              <Links {...{ report, jump }} points={item.evidence} assertions={item.assertions} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function LastPass({
  report,
  jump,
  filter,
  toggle,
  detached,
  notes,
}: Reader & {
  filter: boolean;
  toggle: () => void;
  detached: number;
  notes: () => void;
}) {
  const { since, followUps } = report;
  if (!since) return null;
  const same = since.files.filter(f => f.status === 'Unchanged').length;
  const changed = since.files.length - same;
  return (
    <section class="last-pass">
      <div class="pass-heading">
        <History />
        <h3>Since last pass</h3>
        <code>{since.snapshot.slice(0, 8)}</code>
        {!!same && (
          <button class="secondary" onClick={toggle} aria-pressed={filter}>
            {filter ? 'Show all files' : 'Hide unchanged'}
          </button>
        )}
      </div>
      <p>
        {changed} new or updated · {same} unchanged · {since.gone.length} no longer in the patch
      </p>
      {!!since.gone.length && (
        <details>
          <summary>Files no longer in scope</summary>
          {since.gone.map(path => (
            <code key={path}>{path}</code>
          ))}
        </details>
      )}
      {followUps.map(note => (
        <div class="follow-up" key={note.number}>
          <div>
            <span class={'verdict ' + (note.status === 'Addressed' ? 'measured' : 'attention')}>
              {note.status}
            </span>
            <strong>{note.title}</strong>
          </div>
          <p>{note.reason}</p>
          <small>
            Previous location · {note.path} · {lineLabel(note.side, note.line)}
          </small>
          <Links {...{ report, jump }} points={note.evidence} />
        </div>
      ))}
      {!!followUps.length && (
        <p class="quiet">These assessments reflect the review. Check the cited lines and any recorded runs.</p>
      )}
      {!!detached && (
        <button class="past-link" onClick={notes}>
          {detached} earlier {detached === 1 ? 'discussion' : 'discussions'} without a current anchor{' '}
          <ArrowUpRight />
        </button>
      )}
    </section>
  );
}

export function EarlierNotes({ detached = [] }: Pick<ReaderData, 'detached'>) {
  if (!detached.length) return null;
  return (
    <section class="earlier-notes">
      <h3>Earlier discussions</h3>
      <p>
        The selection changed, was ambiguous, or had a pending reply. Reopen the previous Story for live updates.
      </p>
      {detached.map((topic, i) => (
        <details key={i}>
          <summary>
            {topic.path} · {topic.label} · {topic.messages[0].question}
          </summary>
          <pre>{topic.excerpt}</pre>
          {topic.messages.map(m => (
            <div key={m.id}>
              <b>You</b>
              <p>{m.question}</p>
              {!m.local && (
                <>
                  <b>T3</b>
                  <p>{m.answer || m.error || 'Pending in the original Story'}</p>
                </>
              )}
            </div>
          ))}
        </details>
      ))}
    </section>
  );
}

export function Callers({ report, symbol, jump }: Reader & { symbol: SymbolMatch }) {
  const { definition, references } = symbol;
  const [kind, select] = useState('All');
  const excerpt = (r: SymbolMatch['definition'], side: 'old' | 'new') => {
    const file = report.files.find(f => (side === 'old' ? (f.previous ?? f.path) : f.path) === r.path);
    const row = file?.rows.findIndex(line => line[side] === r.line) ?? -1;
    return (
      <div class="snippet">
        <div>
          <code>
            {r.path} · {side === 'old' ? 'old ' : ''}L{r.line}
          </code>
          {file && row >= 0 && (
            <button onClick={() => jump({ file: file.id, range: { file: file.id, start: row, end: row, side } })}>
              View diff <ArrowUpRight />
            </button>
          )}
        </div>
        <pre>
          {r.lines.map((text, i) => (
            <span key={i} class={i + r.start === r.line ? 'match' : ''}>
              <small>{i + r.start}</small>
              <code>{text || ' '}</code>
            </span>
          ))}
        </pre>
      </div>
    );
  };
  const groups = [
    ['Caller', 'Callers'],
    ['Type', 'Related types'],
    ['Test', 'Dependent tests'],
    ...(references.some(r => r.kind === 'Possible') ? [['Possible', 'Possible matches']] : []),
  ];
  return (
    <div class="callers">
      <h2>
        <GitFork />
        {symbol.qualified ?? symbol.name}
      </h2>
      <p>
        {report.impact?.scope}. Up to eight matches per group.{' '}
        {symbol.resolved
          ? 'sem infers static callers and paths from tests. A path does not prove an assertion. Types and possible matches use names only. Dynamic calls may be missing.'
          : 'Matches use names, so they may refer to another symbol or miss dynamic calls.'}
      </p>
      {excerpt(definition, symbol.side)}
      {!references.length ? (
        <p>No matching callers, tests or types were found in this scope.</p>
      ) : (
        <>
          <div class="explore-tabs">
            {[['All', 'All'], ...groups].map(([value, title]) => (
              <button key={value} class="plain-btn" aria-pressed={kind === value} onClick={() => select(value)}>
                {title} {references.filter(r => value === 'All' || r.kind === value).length}
              </button>
            ))}
          </div>
          {groups.map(([key, name]) => {
            if (kind !== 'All' && key !== kind) return null;
            const hits = references.filter(r => r.kind === key);
            if (!hits.length && kind === 'All') return null;
            return (
              <section key={key}>
                <h3>{name}</h3>
                {hits.length ? (
                  hits.map((r, i) => (
                    <div key={i}>
                      {r.name && <code class="call-path">{[r.name, ...(r.via ?? [])].join(' → ')}</code>}
                      {excerpt(r, 'new')}
                    </div>
                  ))
                ) : (
                  <p>No matches in this scope.</p>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}
