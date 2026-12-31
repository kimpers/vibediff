import { useRef, useState } from 'preact/hooks';
import { ArrowUp, ArrowUpRight, BookOpen, ChevronDown, GitBranch, ListTree } from 'lucide-preact';
import { categories, changes, order, overview, title, totals, type FileId } from './review';
import { useReview } from './session';
import { Architecture } from './Architecture';
import { ChangeDetail, Progress, RiskLink, Status } from './Change';
import { Stats } from './Diff';

const chapters = ['Cache misses', 'Shared promises', 'Service setup', 'Asset events', 'Test coverage', 'Render fixture'];

export function Story() {
  const { visit, show, viewed, readAt, source } = useReview();
  const [active, setActive] = useState<FileId | 'top'>('top');
  const [outline, showOutline] = useState(false);
  const page = useRef<HTMLElement>(null);
  function scroll() {
    const top = page.current!.getBoundingClientRect().top;
    const visible = Array.from(page.current!.querySelectorAll<HTMLElement>('[data-change]'))
      .filter(el => el.getBoundingClientRect().top < top + 140);
    const id = visible.at(-1)?.dataset.change as FileId | undefined;
    if (page.current!.scrollTop + page.current!.clientHeight >= page.current!.scrollHeight - 2) {
      setActive('renderer'); readAt('renderer');
    } else if (active !== (id ?? 'top')) {
      setActive(id ?? 'top'); readAt(id ?? 'cache');
    }
  }
  function top() {
    showOutline(false);
    page.current!.scrollTop = 0;
  }
  return <main class="story">
    <button class="story-mobile" onClick={() => showOutline(!outline)} aria-expanded={outline}>
      <ListTree/> {active === 'top' ? 'Walkthrough' : chapters[order.indexOf(active)]}
      <span>{viewed.length} / {changes.length} reviewed</span><ChevronDown/>
    </button>
    <aside class={'toc' + (outline ? ' is-open' : '')}>
      <div class="toc-body">
        <div class="eyebrow">Walkthrough</div>
        <button class="toc-link" onClick={top} aria-current={active === 'top' ? 'true' : undefined}><BookOpen size={16}/>Overview</button>
        {categories.map((kind, i) => <section key={kind}>
          <h3>{['Critical changes', 'Glue code', 'Tests', 'Test utilities'][i]}</h3>
          {changes.map((item, j) => item.kind === kind && <button class="toc-link" key={item.id}
            aria-current={active === item.id ? 'true' : undefined}
            onClick={() => { showOutline(false); visit(item.id); }}>
            <Status id={item.id}/><span>{chapters[j]}</span>
          </button>)}
        </section>)}
      </div>
      <div class="toc-end"><Progress/>
        <button class="plain-btn" onClick={() => show('discussions')}>Review notes <ArrowUpRight/></button>
      </div>
    </aside>
    <section class="reader" data-page ref={page} onScroll={scroll}>
      <div class="paper">
        <div class="story-intro">
          <div class="story-meta"><GitBranch size={15}/>{source === 'github' ? 'feat/coalesce' : 'HEAD'}<span>→</span>{source === 'github' ? 'main' : 'working tree'}
            <span class="dot"/>6 files<Stats item={totals}/></div>
          <h1>{title}</h1>
          <p class="lead">{overview}</p>
          <RiskLink/>
          <Architecture/>
        </div>
        {changes.map((item, i) => <section class="chapter" key={item.id}>
          <span class="chapter-number">0{i + 1}</span>
          <ChangeDetail id={item.id}/>
        </section>)}
        <div class="end-story">
          <Progress/><button class="secondary" onClick={top}><ArrowUp/>Back to top</button>
          <button class="primary" onClick={() => {
            const next = order.find(id => !viewed.includes(id));
            if (next) visit(next); else show('discussions');
          }}>{viewed.length === order.length ? 'Review notes' : 'First unreviewed'} <ArrowUpRight/></button>
        </div>
      </div>
    </section>
  </main>;
}
