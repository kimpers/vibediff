import { useEffect, useId, useState } from 'preact/hooks';
import { ArrowUpRight, Code2, FolderGit2, GitPullRequest, Network, Workflow, Boxes } from 'lucide-preact';
import { changes, fixture, order, overview, title, totals, type FileId } from './review';
import { invokingThread, useReview } from './session';
import { Stats } from './Diff';
import { RiskLink } from './Change';

const tabs = [
  { id: 'structure', label: 'Architecture', icon: Network },
  { id: 'sequence', label: 'Call trace', icon: Workflow },
  { id: 'modules', label: 'Module depth', icon: Boxes }
] as const;

export function Architecture() {
  const { visit } = useReview();
  const [tab, select] = useState<typeof tabs[number]['id']>('structure');
  const [code, setCode] = useState(false);
  const uid = useId().replaceAll(':', '');
  const [compact, setCompact] = useState(window.innerWidth <= 550);
  useEffect(() => {
    const phone = matchMedia('(max-width: 550px)');
    const resize = () => setCompact(phone.matches);
    phone.addEventListener('change', resize);
    return () => phone.removeEventListener('change', resize);
  }, []);
  const diagram = tab === 'modules' ? null : fixture[tab === 'structure' && compact ? 'compact' : tab];
  function openNode(target: EventTarget | null) {
    if (!(target instanceof Element)) return;
    const id = target.closest('g[data-id]')?.getAttribute('data-id') as FileId;
    if (order.includes(id)) visit(id);
  }
  return <section class="architecture">
    <div class="arch-tabs">
      {tabs.map(({ id, label, icon: Icon }) => <button key={id} aria-pressed={tab === id}
        onClick={() => { select(id); setCode(false); }}><Icon/>{label}</button>)}
      {diagram && <button class="source-btn" title="Mermaid source" aria-label="Mermaid source" aria-pressed={code}
        onClick={() => setCode(!code)}><Code2/></button>}
    </div>
    {diagram ? code ? <pre class="diagram-source">{diagram.source}</pre> : <>
      <div class={'mermaid-view ' + tab} onClick={e => openNode(e.target)}
        onKeyDown={e => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openNode(e.target); }
        }}
        dangerouslySetInnerHTML={{ __html: diagram.svg.replaceAll('arrowhead', uid + '-arrowhead')
          .replaceAll('<g class="node"', '<g role="button" tabindex="0" class="node"') }}/>
      <div class="diagram-caption">{tab === 'structure'
        ? 'Select a module to inspect its change.'
        : 'Illustrative call order from the sample. The old render finishes last.'}
        <span>Mermaid</span></div>
    </> : <div class="depth-list">
      {changes.filter(item => item.depth).map(item =>
        <button key={item.id} onClick={() => visit(item.id)}>
          <span class={'depth ' + item.depth}>{item.depth}</span>
          <span><strong>{item.name}</strong><code>{item.api}</code><span>{item.boundary}</span></span>
          <ArrowUpRight size={15}/>
        </button>)}
    </div>}
  </section>;
}

export function Overview() {
  const { book, source } = useReview();
  return <div class="overview">
    <div class="eyebrow">{source === 'github' ? <GitPullRequest size={14}/> : <FolderGit2 size={14}/>}{source === 'github' ? 'Pull request #418' : 'Local diff'}
      <span>·</span> {changes.length} files <Stats item={totals}/></div>
    <h1>{title}</h1><p class="lead">{overview}</p>
    <RiskLink/>
    <Architecture/>
    <div class="overview-credit">Walkthrough by {book.reviewer} · Comments return to {invokingThread.name} · Simulated</div>
  </div>;
}
