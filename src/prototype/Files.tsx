import { useState } from 'preact/hooks';
import { ChevronDown, ChevronLeft, ChevronRight, Folder, ListFilter, PanelLeft, PanelRight, Search, X } from 'lucide-preact';
import { change, changes, order, tests } from './review';
import { useReview } from './session';
import { Diff } from './Diff';
import { Category, Explanation, Progress, ReviewActions, RiskLink, Status } from './Change';

function FileTree({ close }: { close: () => void }) {
  const { file, visit, viewed, discussions } = useReview();
  const [query, setQuery] = useState('');
  const [pending, setPending] = useState(false);
  const [folded, setFolded] = useState<string[]>([]);
  const visible = changes.filter(c => (!pending || !viewed.includes(c.id)) &&
    (c.path + ' ' + c.kind).toLowerCase().includes(query.toLowerCase()));
  return <aside class="file-tree" aria-label="File navigator">
    <div class="tree-title"><strong>Changed files</strong><span>{visible.length}</span>
      <button class="icon-btn" aria-label="Only unreviewed files" aria-pressed={pending}
        title="Only unreviewed" onClick={() => setPending(!pending)}><ListFilter/></button>
    </div>
    <label class="filter-input"><Search size={14}/>
      <input placeholder="Filter by path or type" aria-label="Filter files" value={query} onInput={e => setQuery(e.currentTarget.value)}/>
      {query && <button class="icon-btn" aria-label="Clear filter" onClick={() => setQuery('')}><X/></button>}
    </label>
    <div class="folders">
      {['src', 'test'].map(dir => {
        const items = visible.filter(c => c.path.startsWith(dir + '/'));
        if (!items.length) return null;
        const closed = folded.includes(dir);
        return <section key={dir}>
          <button class="folder-btn" aria-expanded={!closed}
            onClick={() => setFolded(closed ? folded.filter(f => f !== dir) : [...folded, dir])}>
            {closed ? <ChevronRight/> : <ChevronDown/>}<Folder/>{dir}<span>{items.length}</span>
          </button>
          {!closed && items.map(item => {
            const notes = discussions.filter(d => d.range.file === item.id && !d.resolved).length;
            return <button key={item.id} class="file-row" onClick={() => { visit(item.id); close(); }}
              aria-current={file === item.id ? 'true' : undefined}>
              <Status id={item.id}/><span>{item.filename}</span>
              {notes > 0 && <small>{notes}</small>}<b class={item.removed ? 'modified' : 'positive'}>{item.removed ? 'M' : 'A'}</b>
            </button>;
          })}
        </section>;
      })}
      {!visible.length && <div class="no-match">No matching files<button class="plain-btn" onClick={() => { setPending(false); setQuery(''); }}>Clear filters</button></div>}
    </div>
    <Progress/>
  </aside>;
}

export function Files() {
  const { file, show, visit, step, locate } = useReview();
  const item = change(file);
  const [tree, toggleTree] = useState(() => window.innerWidth > 1040);
  const [notes, toggleNotes] = useState(true);
  return <main class="files-layout">
    <h1 class="sr-only">File review · {item.path}</h1>
    <div class="workbar">
      <button class="icon-btn tree-toggle" aria-label="Toggle file tree" aria-pressed={tree} onClick={() => toggleTree(!tree)}><PanelLeft/></button>
      <button class="secondary small-tree" aria-pressed={tree} onClick={() => toggleTree(!tree)}><PanelLeft/>Files</button>
      <Category item={item}/><ReviewActions id={file}/>
      <div class="spacer"/>
      <RiskLink compact/>
      <div class="pager">
        <button aria-label="Previous file" class="icon-btn" onClick={() => step(-1)}><ChevronLeft/></button>
        <span>{order.indexOf(file) + 1}/{order.length}</span>
        <button aria-label="Next file" class="icon-btn" onClick={() => step(1)}><ChevronRight/></button>
      </div>
      <button class="icon-btn" aria-label="Toggle reviewer notes" aria-pressed={notes}
        onClick={() => toggleNotes(!notes)}><PanelRight/></button>
    </div>
    <div class="file-body">
      {tree && <FileTree close={() => { if (window.innerWidth <= 1040) toggleTree(false); }}/> }
      <div class="workarea" data-page key={file} data-change={file}>
        <section class="editor" data-page>
          {item.kind !== 'Critical' && <Explanation item={item}/>}
          <Diff item={item}/>
        </section>
        {notes && <aside class="inspector" aria-label="Reviewer notes" data-page>
          <div class="eyebrow">Reviewer notes</div><h2>{item.title}</h2>
          {item.kind === 'Critical' && <Explanation item={item}/>}
          {item.depth && <div class="interface-note">
            <h3>{item.depth} module</h3><code>{item.api}</code><p>{item.boundary}</p>
          </div>}
          <h3>Related evidence</h3>
          {item.id !== 'tests' ? <button class="source-ref" onClick={() => locate({ file: 'tests', start: tests[3].start, end: tests[3].end })}>
            thumbnails.test.ts:42<ChevronRight size={14}/></button> :
            <button class="source-ref" onClick={() => visit('cache')}>thumbnail-cache.ts<ChevronRight size={14}/></button>}
          <button class="source-ref" onClick={() => show('overview')}>Architecture &amp; trace<ChevronRight size={14}/></button>
        </aside>}
      </div>
    </div>
    <div class="work-status"><span>TypeScript</span><span>J / K <b>switch file</b></span><span>V <b>reviewed</b></span>
      <span>F <b>flag</b></span><button onClick={() => show('shortcuts')}>? &nbsp; Shortcuts</button></div>
  </main>;
}
