import {
  ArrowUpRight, Check, ChevronRight, Circle, CircleAlert, CircleCheck,
  Flag, FlaskConical, Play, Square, SquareCheck
} from 'lucide-preact';
import { change, changes, finding, gap, order, removedGuard, riskyWrite, tests, type Change, type FileId } from './review';
import { useReview } from './session';
import { Diff } from './Diff';

export function Progress() {
  const { viewed } = useReview();
  return <div class="progress">
    <div><span>Reviewed</span><b>{viewed.length} / {order.length}</b></div>
    <div class="progress-track"><span style={{ width: (viewed.length / order.length) * 100 + '%' }}/></div>
  </div>;
}

export function Status({ id }: { id: FileId }) {
  const { viewed, flagged } = useReview();
  if (flagged.includes(id)) return <Flag class="warning" size={15}/>;
  return viewed.includes(id) ? <CircleCheck class="positive" size={15}/> : <Circle class="faint" size={15}/>;
}

export function ReviewActions({ id }: { id: FileId }) {
  const { viewed, mark, flagged, flag } = useReview();
  const reviewed = viewed.includes(id);
  const saved = flagged.includes(id);
  return <div class="review-actions">
    <button class="plain-btn" aria-label={saved ? "Flagged" : "Flag for later"} aria-pressed={saved} onClick={() => flag(id)}>
      <Flag/>{saved ? 'Flagged' : 'Flag for later'}
    </button>
    <button class="plain-btn" aria-label={reviewed ? "Reviewed" : "Mark reviewed"} aria-pressed={reviewed} onClick={() => mark(id)}>
      {reviewed ? <SquareCheck/> : <Square/>}{reviewed ? 'Reviewed' : 'Mark reviewed'}
    </button>
  </div>;
}

export function Category({ item }: { item: Change }) {
  return <span class={'category ' + item.kind.toLowerCase().split(' ')[0]}>{item.kind}</span>;
}

export function RiskLink({ compact = false }: { compact?: boolean }) {
  const { show } = useReview();
  return <button class={'risk-link' + (compact ? ' compact' : '')} onClick={() => show('finding')}>
    <CircleAlert size={17}/><span><strong>{compact ? '1 test gap' : finding}</strong>
      {!compact && <span>See the missing test and the two possible finish orders.</span>}</span>
    <ChevronRight size={16}/>
  </button>;
}

function TestList() {
  const { locate, show } = useReview();
  return <div class="test-list">
    {tests.map(t => <button key={t.name} onClick={() => locate({ file: 'tests', start: t.start, end: t.end })}>
      <CircleCheck size={16}/><span><strong>{t.name}</strong><span>{t.reason}</span></span>
      <small>L{t.start + 1} <ArrowUpRight size={13}/></small>
    </button>)}
    <button class="missing" onClick={() => show('finding')}>
      <CircleAlert size={16}/><span><strong>Missing · Old render finishes last</strong><span>{gap}</span></span>
      <small>Inspect <ArrowUpRight size={13}/></small>
    </button>
  </div>;
}

export function Explanation({ item }: { item: Change }) {
  const { visit, locate, show } = useReview();
  return <div class="explanation">
    <p>{item.summary}</p>
    {item.rationale && <p><strong>Why this approach</strong> {item.rationale}</p>}
    {item.tradeoff && <p><strong>{item.id === 'cache' ? 'What breaks' : 'Trade-off'}</strong> {item.tradeoff}</p>}
    {item.id === 'cache' && <div class="evidence">
      <button onClick={() => locate(removedGuard)}>Removed check <span>−19</span></button>
      <button onClick={() => locate(riskyWrite)}>Cache write <span>L22</span></button>
      <button onClick={() => locate({ file: 'tests', start: tests[3].start, end: tests[3].end })}>Last test <span>L{tests[3].start + 1}</span></button>
      <button onClick={() => show('finding')}><Play/>Replay race</button>
    </div>}
    {item.id === 'flight' && <div class="evidence"><button onClick={() => visit('tests')}><FlaskConical/>See the four tests</button></div>}
    {item.id === 'tests' && <TestList/>}
  </div>;
}

export function ChangeDetail({ id }: { id: FileId }) {
  const item = change(id);
  return <article class="change" data-change={id}>
    <Category item={item}/>
    <h2>{item.title}</h2>
    <Explanation item={item}/>
    <Diff item={item} key={id}/>
    <ReviewActions id={id}/>
  </article>;
}

export function FilePicker() {
  const { visit, file } = useReview();
  return <div class="file-picker">
    {changes.map(item => <button key={item.id} onClick={() => visit(item.id)}
      aria-current={file === item.id ? 'true' : undefined}>
      <Status id={item.id}/><span>{item.path}</span><Category item={item}/>
      {file === item.id ? <Check/> : <ChevronRight/>}
    </button>)}
    <Progress/>
  </div>;
}
