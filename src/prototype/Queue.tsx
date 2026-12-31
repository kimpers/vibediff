import { useState } from 'preact/hooks';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Flag, ListChecks, SkipForward } from 'lucide-preact';
import { change, type FileId } from './review';
import { useReview } from './session';
import { Category, Explanation, Progress, RiskLink, Status } from './Change';
import { Diff } from './Diff';

const priority: FileId[] = ['cache', 'tests', 'flight', 'events', 'service', 'renderer'];

export function Queue() {
  const { file, target, visit, mark, flag, flagged, viewed, show, discussions } = useReview();
  const [summaryFor, summarize] = useState<typeof target>();
  const recap = summaryFor === target;
  const item = change(file);
  const pos = priority.indexOf(file);
  const reviewed = viewed.includes(file);
  const saved = flagged.includes(file);
  const pending = priority.filter(id => !viewed.includes(id) && !flagged.includes(id));
  function go(id: FileId) {
    visit(id);
  }
  function advance() {
    const next = [...priority.slice(pos + 1), ...priority.slice(0, pos)].find(id => pending.includes(id));
    if (next) go(next); else summarize(target);
  }
  return <main class="queue">
    <aside class="queue-nav">
      <div class="queue-caption"><ListChecks size={18}/><b>Decision queue</b><span>By risk</span></div>
      {priority.map((id, i) => <button key={id} aria-current={!recap && id === file ? 'true' : undefined}
        onClick={() => go(id)}>
        <span class="q-num">0{i + 1}</span><span>{change(id).question}</span><Status id={id}/>
      </button>)}
      <button class="recap-btn" aria-current={recap ? 'true' : undefined} onClick={() => summarize(target)}>Review summary <ArrowRight/></button>
      <Progress/>
    </aside>
    <section class="decision-area">
      {recap ? <div class="recap" data-page>
        <div class="eyebrow">Review summary</div><h1>{pending.length ? pending.length + ' decisions left' : 'End of the queue'}</h1>
        <p>{viewed.length} reviewed · {flagged.length} flagged · {discussions.filter(d => !d.resolved).length} open discussions</p>
        {priority.map(id => <button class="recap-item" key={id} onClick={() => go(id)}>
          <Status id={id}/>{change(id).question}<ChevronRight/>
        </button>)}
        <div class="modal-actions">
          <button class="secondary" onClick={() => show('discussions')}>Open review notes</button>
          <button class="primary" onClick={() => go(pending[0] ?? flagged[0] ?? priority[0])}>Revisit queue<ArrowRight/></button>
        </div>
      </div> : <>
        <div class="decision-scroll" key={file} data-page>
          <article class="decision" data-change={file}>
            <div class="decision-meta">
              <span>Decision {pos + 1} of {priority.length}</span><Category item={item}/><div class="spacer"/><RiskLink compact/>
            </div>
            <div class="queue-steps">{priority.map((id, i) =>
              <button key={id} aria-current={id === file ? 'step' : undefined} title={change(id).question}
                aria-label={'Decision ' + (i + 1)} class={flagged.includes(id) ? 'flagged' : viewed.includes(id) ? 'done' : ''}
                onClick={() => go(id)}/>)}</div>
            <h1>{item.question}</h1>
            <Explanation item={item}/>
            <Diff item={item}/>
          </article>
        </div>
        <footer class="verdict">
          <button class="icon-btn" aria-label="Previous decision" onClick={() => go(priority[(pos + priority.length - 1) % priority.length])}><ChevronLeft/></button>
          <button class="plain-btn" onClick={() => pos === priority.length - 1 ? summarize(target) : go(priority[pos + 1])}>
            <SkipForward/>{pos === priority.length - 1 ? 'Summary' : 'Skip'}
          </button>
          <div class="spacer"/>
          <button class="secondary" aria-pressed={saved} onClick={() => { flag(file); if (!saved) advance(); }}><Flag/>{saved ? 'Unflag' : 'Flag'}<span class="wide-label">{saved ? '' : ' & next'}</span></button>
          <button class={reviewed ? 'secondary' : 'primary'} onClick={() => { mark(file); if (!reviewed) advance(); }}>
            <Check/>{reviewed ? 'Undo review' : 'Reviewed'}{!reviewed && <ChevronRight/>}
          </button>
        </footer>
      </>}
    </section>
  </main>;
}
