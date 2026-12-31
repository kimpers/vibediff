import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  ArrowRight, Bot, Check, ChevronRight, CircleCheck, Copy as CopyIcon, Flag, FolderGit2, GitPullRequest,
  Heart, LockKeyhole, MessageCircle, MessagesSquare, RefreshCw, Sparkles, X
} from 'lucide-preact';
import { change, order, rangeLabel, selectedRows, title } from './review';
import { designs, invokingThread, reviewers, sources, useReview, type Panel } from './session';
import { FilePicker, Progress } from './Change';
import { Overview } from './Architecture';
import { Finding } from './Race';

function Copy({ content, label }: { content: string; label: string }) {
  const [manual, setManual] = useState(false);
  const [copied, setCopied] = useState('');
  return <>
    <button class="secondary" onClick={async () => {
      try {
        await navigator.clipboard.writeText(content);
        setCopied(content);
      } catch { setManual(true); }
    }}>{copied === content ? <><Check/>Copied</> : <><CopyIcon/>{label}</>}</button>
    {manual && <textarea class="manual-copy" readOnly aria-label="Text to copy" value={content}
      ref={el => { if (el) el.select(); }}/>}
  </>;
}

function Setup() {
  const { source, reviewer, configure, ephemeral, reset, viewed, discussions, flagged } = useReview();
  const [choice, select] = useState(source);
  const [generator, choose] = useState(reviewer);
  const [confirm, ask] = useState(false);
  return <div class="setup">
    <h2>Generate a walkthrough</h2>
    <p>Try the same six-file change from a pull request or a working tree. Each source keeps its own review progress.</p>
    <h3>Source</h3>
    <div class="choices">{(Object.keys(sources) as (keyof typeof sources)[]).map(id =>
      <button key={id} aria-pressed={choice === id} onClick={() => select(id)}>
        {id === 'github' ? <GitPullRequest/> : <FolderGit2/>}<span>{sources[id].name}</span>{choice === id && <Check/>}
      </button>)}</div>
    <div class="source-detail"><strong>{choice === 'github' ? '#418 · ' : ''}{title}</strong>
      <code>{sources[choice].detail}</code></div>
    <h3>Generate the walkthrough with</h3>
    <div class="reviewers">{reviewers.map((name, i) =>
      <button key={name} aria-pressed={generator === name} onClick={() => choose(name)}>
        {i < 2 ? <Bot/> : <MessagesSquare/>}<span><strong>{name}</strong>
          <small>{i < 2 ? 'Model' : name === invokingThread.name ? 'Started this review' : 'Existing T3 thread'}</small></span>{generator === name && <Check/>}
      </button>)}</div>
    <div class="comment-default"><MessagesSquare size={16}/><span>All line comments and replies return to <strong>{invokingThread.name}</strong>, the thread that started this review. Changing the reviewer keeps that destination.</span></div>
    <div class="notice"><LockKeyhole size={16}/><span><b>Local simulation.</b> No repository, model or T3 connection. Replies are scripted.
      {ephemeral ? ' Progress lasts until this preview closes.' : ' Progress is saved in this browser.'}</span></div>
    <div class="modal-actions">
      {choice === source && !!(viewed.length || discussions.length || flagged.length) &&
        <button class="plain-btn" onClick={() => ask(!confirm)}><RefreshCw/>Reset progress</button>}
      <button class="primary" onClick={() => configure(choice, generator)}><Sparkles/>Generate sample review</button>
    </div>
    {confirm && choice === source && <div class="reset-confirm">Clear flags, comments and progress for this source?
      <button class="secondary" onClick={() => ask(false)}>Keep</button>
      <button class="secondary warning" onClick={reset}>Clear review</button></div>}
  </div>;
}

function Discussions() {
  const { discussions, flagged, viewed, locate, visit, source } = useReview();
  const [filter, setFilter] = useState('All');
  const filtered = discussions.filter(d => filter === 'All' || (d.resolved ? 'Resolved' : 'Open') === filter);
  const exportText = [
    '# ' + title, sources[source].revision, 'Started in ' + invokingThread.name + ' (simulated)',
    viewed.length + '/' + order.length + ' files reviewed',
    ...flagged.map(id => 'Flagged · ' + change(id).path),
    ...discussions.flatMap(d => {
      const item = change(d.range.file);
      return [
        '', '## ' + item.path + ' · ' + rangeLabel(d.range) + (d.resolved ? ' (resolved)' : ' (open)'),
        '~~~diff', ...selectedRows(d.range)
          .map(row => (!row.old ? '+' : !row.new ? '-' : ' ') + row.text), '~~~',
        ...d.exchanges.flatMap(e => ['You — ' + e.question, invokingThread.name + ' (simulated) — ' + e.answer])
      ];
    })
  ].join('\n');
  return <div class="discussion-list">
    <h2>Review notes</h2>
    <div class="comment-default"><MessagesSquare size={16}/>Started in {invokingThread.name} · Simulated</div>
    <Progress/>
    {flagged.length > 0 && <><h3>Flagged for later</h3>{flagged.map(id =>
      <button class="flagged-file" key={id} onClick={() => visit(id)}>
        <Flag size={15}/>{change(id).path}<ChevronRight size={15}/></button>)}</>}
    <div class="segments">{['All', 'Open', 'Resolved'].map(key =>
      <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>{key}</button>)}</div>
    {filtered.map(d => <button class="thread-link" key={d.id} onClick={() => locate(d.range, 'locate', d.id)}>
      {d.resolved ? <CircleCheck class="positive"/> : <MessageCircle/>}
      <span><strong>{change(d.range.file).filename} · {rangeLabel(d.range)}</strong>
        <span>{d.exchanges[0].question}</span><small>{d.exchanges.length} {d.exchanges.length === 1 ? 'reply' : 'replies'} · {d.resolved ? 'Resolved' : 'Open'}</small></span>
      <ChevronRight/>
    </button>)}
    {!filtered.length && <div class="empty-notes"><MessagesSquare/>
      <h3>{discussions.length ? 'No matching discussions' : 'No discussions yet'}</h3>
      <p>Select a diff line or drag a range to ask a private question.</p>
      {!discussions.length && <button class="secondary" onClick={() => visit('cache')}>Open cache diff<ArrowRight/></button>}
    </div>}
    <div class="modal-actions"><Copy content={exportText} label="Copy review notes"/></div>
  </div>;
}

function Compare() {
  const { book, switchTo, update, mode, ephemeral } = useReview();
  const favorite = designs.find(d => d.id === book.favorite);
  const content = ['VibeDiff prototype feedback', 'Preferred design — ' + (favorite?.name ?? 'Undecided'),
    ...designs.filter(d => book.feedback[d.id]?.trim()).map(d => d.name + ' — ' + book.feedback[d.id])].join('\n');
  return <div class="compare">
    <h2>Compare the five designs</h2>
    <p>Try the same task in each. Find the missing cache check, ask about it on the diff, then find the test that misses the race.</p>
    <div class="compare-rows">{designs.map(({ id, name, pitch, icon: Icon }) =>
      <div class="compare-row" key={id}>
        <button class="design-link" onClick={() => switchTo(id)}>
          <Icon/><span><strong>{name} {mode === id && <small>Current</small>}</strong><span>{pitch}</span></span>
          <ChevronRight/>
        </button>
        <button class="icon-btn heart" aria-label={'Favorite ' + name} aria-pressed={book.favorite === id}
          onClick={() => update({ favorite: book.favorite === id ? undefined : id })}><Heart/></button>
        <input type="text" aria-label={name + ' feedback'} placeholder="What would you keep or change?"
          value={book.feedback[id] ?? ''} onInput={e => update({ feedback: { ...book.feedback, [id]: e.currentTarget.value } })}/>
      </div>)}</div>
    <div class="modal-actions"><span>{ephemeral ? 'Kept in this preview' : 'Saved locally'} · Never sent</span><Copy content={content} label="Copy feedback"/></div>
  </div>;
}

function Shortcuts() {
  return <div class="shortcuts">
    <h2>Review controls</h2>
    {[
      ['1 – 5', 'Switch prototype'], ['J / K', 'Next or previous file'], ['V', 'Toggle reviewed'],
      ['F', 'Flag for later'], ['N', 'Open review notes'], ['?', 'Show shortcuts'],
      ['Drag', 'Select a range in the line numbers'], ['Shift + click', 'Extend a selection'],
      ['↑ / ↓', 'Move through a focused diff'], ['Shift + ↑ / ↓', 'Extend a range, then press Enter to comment'],
      ['Ctrl / ⌘ + Enter', 'Send the current comment'], ['Esc', 'Close a dialog or cancel a comment']
    ].map(([key, description]) => <div key={key}><span>{description}</span><kbd>{key}</kbd></div>)}
    <p>On a touch screen, tap a line or drag the line numbers. The five designs share notes and reviewed files for the selected source.</p>
  </div>;
}

const panels = {
  setup: ['Sample setup', Setup], discussions: ['Discussions', Discussions], compare: ['Design feedback', Compare],
  overview: ['Review overview', Overview], finding: ['Review finding', Finding], files: ['Changed files', FilePicker],
  shortcuts: ['Keyboard shortcuts', Shortcuts]
} as const;

export function Dialog({ panel }: { panel: Panel }) {
  const { show } = useReview();
  const ref = useRef<HTMLDialogElement>(null);
  const [name, Content] = panels[panel];
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, [panel]);
  return <dialog ref={ref} class={'dialog modal-' + panel} aria-label={name}
    onCancel={e => { e.preventDefault(); show(null); }}
    onClick={e => { if (e.target === ref.current) show(null); }}>
    <div class="dialog-inside">
      <div class="dialog-top"><span>{name}</span><button class="icon-btn" aria-label="Close dialog" onClick={() => show(null)}><X/></button></div>
      <div class="dialog-scroll"><Content/></div>
    </div>
  </dialog>;
}
