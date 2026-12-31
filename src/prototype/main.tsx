import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import {
  ArrowLeftRight, Bot, ChevronDown, Files as FilesIcon, FolderGit2, GitPullRequest,
  Keyboard, LayoutList, MessageSquare, MessagesSquare, Plus
} from 'lucide-preact';
import { designs, ReviewSession, sources, useReview } from './session';
import { Dialog } from './Panels';
import { Story } from './Story';
import { Files } from './Files';
import { MapView } from './MapView';
import { Queue } from './Queue';
import { Lab } from './Lab';

const views = { story: Story, files: Files, map: MapView, queue: Queue, lab: Lab };
function Header() {
  const { mode, show, switchTo, discussions, source, reviewer, flagged } = useReview();
  const count = discussions.filter(d => !d.resolved).length + flagged.length;
  return <header class="global">
    <div class="topline">
      <div class="brand"><svg aria-hidden="true" viewBox="0 0 28 28" width="28" height="28">
        <rect width="28" height="28" rx="7" fill="#3457ef"/>
        <path d="M5 6.8h4.9L15 18l-2.5 5.1Z" fill="white"/><path d="M18.3 6.8H23l-7.5 16.3h-4.7Z" fill="white"/>
        <path d="m13 7 3.8-.1-2.1 5L13 8.3Z" fill="#9ab6ff"/>
      </svg><span>vibediff</span>
        <button class="new-btn" onClick={() => show('setup')}><Plus/>New review</button>
      </div>
      <nav aria-label="Prototypes">{designs.map(({ id, name, icon: Icon, pitch }, i) =>
        <button key={id} aria-current={mode === id ? 'page' : undefined} aria-label={name}
          title={i + 1 + ' · ' + pitch} onClick={() => switchTo(id)}><Icon/>{name}</button>)}</nav>
      <div class="global-right">
        <button class="icon-btn keyboard" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => show('shortcuts')}><Keyboard/></button>
        <button class="compare-btn" onClick={() => show('compare')} aria-label="Compare designs" title="Compare designs"><ArrowLeftRight/><span>Compare</span></button>
      </div>
    </div>
    <div class="contextline">
      <button class="source-trigger" title="Change review source" aria-label="Change review source" onClick={() => show('setup')}>
        {source === 'github' ? <GitPullRequest/> : <FolderGit2/>}<span class="repo">luma / </span>image-service
        <b>{sources[source].ref}</b><ChevronDown/>
      </button>
      <span class="v-divider"/>
      <button class="overview-trigger" onClick={() => show('overview')} aria-label="Review overview" title="Review overview"><LayoutList/><span>Overview</span></button>
      <button class="file-trigger" onClick={() => show('files')} aria-label="All changed files" title="All changed files"><FilesIcon/><span>6 files</span></button>
      <div class="spacer"/>
      <button class="reviewer-trigger" aria-label="Choose reviewer" title={'Simulated reviewer · ' + reviewer} onClick={() => show('setup')}>
        {reviewer.startsWith('T3') ? <MessagesSquare/> : <Bot/>}<span>{reviewer}</span>
        <small>Demo</small><ChevronDown/>
      </button>
      <button class="note-trigger" aria-label="Review notes" title="Review notes (N)" onClick={() => show('discussions')}>
        <MessageSquare/><span>Notes</span><b>{count}</b>
      </button>
    </div>
  </header>;
}

function Workspace() {
  const { mode, switchTo, file, panel, source, show, toast, mark, flag, step } = useReview();
  const View = views[mode];
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      if (panel || e.altKey || e.metaKey || e.ctrlKey || e.isComposing || e.defaultPrevented ||
          (e.target as HTMLElement)?.closest?.('textarea, input, select, [contenteditable]')) return;
      const key = e.key.toLowerCase();
      if (/^[1-5]$/.test(key)) switchTo(designs[Number(key) - 1].id);
      else if (key === '?') show('shortcuts');
      else if (key === 'n') show('discussions');
      else if (key === 'j' || key === 'k') step(key === 'j' ? 1 : -1);
      else if (key === 'v' && !e.repeat) mark(file);
      else if (key === 'f' && !e.repeat) flag(file);
      else return;
      e.preventDefault();
    }
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
  return <div class={'workspace mode-' + mode}>
    <Header/>
    <View key={source}/>
    {panel && <Dialog key={panel} panel={panel}/>}
    {toast && <div role="status" class="toast">{toast}</div>}
  </div>;
}

render(<ReviewSession><Workspace/></ReviewSession>, document.getElementById('vibediff')!);
