import { createContext, type ComponentChildren } from 'preact';
import { useContext, useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { BookOpen, Columns3, FlaskConical, Network, Layers3 } from 'lucide-preact';
import { order, sampleThreads, simulatedAnswer, type FileId, type Selection } from './review';

export const designs = [
  { id: 'story', name: 'Story', icon: BookOpen, pitch: 'Read the rationale in order, with the patch beside each claim.' },
  { id: 'files', name: 'Files', icon: Columns3, pitch: 'Inspect source first, with a file tree and review notes.' },
  { id: 'map', name: 'Map', icon: Network, pitch: 'Trace calls across module boundaries and inspect each node.' },
  { id: 'queue', name: 'Queue', icon: Layers3, pitch: 'Decide one question at a time and flag anything unresolved.' },
  { id: 'lab', name: 'Lab', icon: FlaskConical, pitch: 'Change the event order and compare the results with the tests.' }
] as const;
export type Design = typeof designs[number]['id'];
export type Panel = 'setup' | 'discussions' | 'compare' | 'overview' | 'finding' | 'files' | 'shortcuts';
export const sources = {
  github: { name: 'GitHub PR', ref: '#418', detail: 'luma/image-service · main ← feat/coalesce', revision: 'PR #418 · 7c30be1' },
  local: { name: 'Local diff', ref: 'Working tree', detail: '~/luma/image-service · HEAD → working tree', revision: 'Local · working tree 7c30be1' }
};
// Each demo launch owns its return address. Choosing a walkthrough generator
// never reassigns comments, even when another T3 thread generates the review.
const from = new URLSearchParams(location.search).get('from');
export const invokingThread = sampleThreads.find(t => t.id === from) ?? sampleThreads[0];
export const reviewers = ['GPT-5.5', 'Claude Opus', ...sampleThreads.map(t => t.name)];
type Source = keyof typeof sources;
export type Discussion = {
  id: string; range: Selection; resolved: boolean;
  exchanges: { question: string; answer: string }[];
};
type Progress = { viewed: FileId[]; flagged: FileId[]; discussions: Discussion[] };
type RecordBook = {
  source: Source;
  reviewer: string;
  reviews: Record<Source, Progress>;
  favorite?: Design;
  feedback: Partial<Record<Design, string>>;
};
type Target = { file: FileId; range?: Selection; action?: 'ask' | 'locate' | 'show'; thread?: string };

const storageKey = 'vibediff.thumbnail.7c30be1.' + invokingThread.id;
function emptyReview(): Progress {
  return { viewed: [], flagged: [], discussions: [] };
}
function restore(): RecordBook {
  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) return JSON.parse(raw);
  } catch { /* Embedded previews may only allow in-memory state. */ }
  return {
    source: 'github', reviewer: reviewers[0], reviews: { github: emptyReview(), local: emptyReview() },
    feedback: {}
  };
}
function requestedDesign() {
  return designs.find(d => d.id === location.hash.slice(1))?.id ?? 'story';
}

function useSession() {
  const [book, setBook] = useState(restore);
  const [ephemeral, setEphemeral] = useState(false);
  const [mode, changeMode] = useState<Design>(requestedDesign);
  const [panel, show] = useState<Panel | null>(null);
  const [target, setTarget] = useState<Target>({ file: 'cache' });
  const [reading, readAt] = useState<FileId>('cache');
  const [toast, say] = useState('');
  const [drafts, setDrafts] = useState<Partial<Record<FileId, { range: Selection; text: string }>>>({});
  const { source, reviewer } = book;
  const progress = book.reviews[source];
  const file = target.file;
  const current = mode === 'story' ? reading : file;

  useEffect(() => {
    try { localStorage.setItem(storageKey, JSON.stringify(book)); }
    catch { setEphemeral(true); }
  }, [book]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => say(''), 2300);
    return () => clearTimeout(timer);
  }, [toast]);

  function update(field: Partial<RecordBook>) {
    setBook(prev => ({ ...prev, ...field }));
  }
  function save(p: Partial<Progress>) {
    update({ reviews: { ...book.reviews, [source]: { ...progress, ...p } } });
  }
  function switchTo(id: Design) {
    show(null);
    readAt('cache');
    changeMode(id);
    setTarget({ file: 'cache' });
    try { history.replaceState(null, '', '#' + id); } catch { /* Sandbox URL is read-only. */ }
  }
  function configure(id: Source, reviewer: string) {
    update({ source: id, reviewer });
    if (id !== source) {
      readAt('cache');
      setTarget({ file: 'cache' });
      setDrafts({});
    }
    show(null);
    say('Sample review ready · ' + reviewer);
  }
  function visit(id: FileId) {
    show(null);
    setTarget({ file: id, action: 'show' });
  }
  function locate(range: Selection, action: 'locate' | 'ask' = 'locate', thread?: string) {
    show(null);
    setTarget({ file: range.file, range, action, thread });
  }
  function draft(id: FileId, range?: Selection, text = '') {
    setDrafts(previous => ({ ...previous, [id]: range ? { range, text } : undefined }));
  }
  function mark(id: FileId, reviewed = !progress.viewed.includes(id)) {
    const viewed = progress.viewed.filter(v => v !== id);
    if (reviewed) viewed.push(id);
    save({ viewed });
  }
  function flag(id: FileId) {
    const flagged = progress.flagged.includes(id) ? progress.flagged.filter(v => v !== id) : [...progress.flagged, id];
    save({ flagged });
  }
  function send(range: Selection, text: string, thread?: Discussion) {
    const question = text.trim();
    if (!question) return;
    const exchange = { question, answer: simulatedAnswer(range, question, invokingThread) };
    if (thread) {
      save({ discussions: progress.discussions.map(d => d.id === thread.id
        ? { ...d, exchanges: [...d.exchanges, exchange], resolved: false } : d) });
    } else {
      const id = String(progress.discussions.length + 1);
      save({ discussions: [...progress.discussions, { id, range, resolved: false, exchanges: [exchange] }] });
      draft(range.file);
    }
  }
  function resolve(id: string) {
    save({ discussions: progress.discussions.map(d => d.id === id ? { ...d, resolved: !d.resolved } : d) });
  }

  // Navigation targets a file, a range, or an existing discussion in any of
  // the five presentations. The article is the only continuous document.
  useLayoutEffect(() => {
    const root = document.getElementById('vibediff')!;
    const node = root.querySelector<HTMLElement>('[data-change="' + file + '"]');
    if (!target.action || !node || (target.action === 'show' && mode !== 'story' && mode !== 'lab')) {
      root.querySelectorAll('[data-page]').forEach(el => el.scrollTop = 0);
      return;
    }
    const selector = target.thread ? '[data-discussion="' + target.thread + '"]'
      : target.range ? '[data-row="' + target.range.start + '"]' : '';
    const frame = requestAnimationFrame(() => {
      const child = selector ? node.querySelector<HTMLElement>(selector) : null;
      (child ?? node).scrollIntoView({ block: child ? 'center' : 'start', inline: 'nearest' });
    });
    return () => cancelAnimationFrame(frame);
  }, [target, mode]);

  function step(delta: number) {
    const index = order.indexOf(current);
    visit(order[(index + delta + order.length) % order.length]);
  }
  return {
    ...progress, book, mode, file: current, readAt, target, panel, source, reviewer, drafts, toast, ephemeral,
    update, switchTo, show, visit, locate, draft, mark, flag, send, resolve, step, configure,
    reset: () => { save(emptyReview()); setDrafts({}); setTarget({ file: 'cache' }); show(null); }
  };
}

const Session = createContext<ReturnType<typeof useSession> | null>(null);
export function ReviewSession({ children }: { children: ComponentChildren }) {
  return <Session.Provider value={useSession()}>{children}</Session.Provider>;
}
export function useReview() {
  return useContext(Session)!;
}
