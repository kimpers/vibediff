import { display, failure, type Bridge } from './bridge';
import type { Report, State } from '../engine/session';
import { messageId } from './Batch';

function open(url: string) {
  window.open(url, '_blank', 'noopener,noreferrer');
}

// Only an exported page owns its own storage. An embedded preview may have
// an opaque origin. Keep that usable and tell the reviewer notes are volatile.
function portable(report: Report) {
  const key = 'vibediff:story:' + (report.noteKey ?? report.id);
  let state: State = { progress: { viewed: [], flagged: [], resolved: [] }, messages: [] };
  let volatile = false;
  try {
    const saved = localStorage.getItem(key);
    if (saved) {
      const restored: State = JSON.parse(saved);
      const { viewed, flagged, resolved } = restored.progress;
      const files = new Map(report.files.map(file => [file.id, file.rows]));
      if (
        ![viewed, flagged, resolved, restored.messages].every(Array.isArray) ||
        ![...viewed, ...flagged].every(id => files.has(id)) ||
        !restored.messages.every(({ range, question, root }) => {
          const rows = files.get(range.file);
          return (
            typeof question === 'string' && typeof root === 'string' && rows?.[range.start] && rows[range.end]
          );
        })
      )
        throw new Error('Invalid stored review notes.');
      state = restored;
    }
    localStorage.setItem(key, JSON.stringify(state));
  } catch {
    volatile = true;
  }
  function update(next: State) {
    state = next;
    if (volatile) return;
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      volatile = true;
    }
  }
  const bridge: Bridge = {
    open,
    mode: 'file',
    get volatile() {
      return volatile;
    },
    state: async () => state,
    save: async progress => update({ ...state, progress }),
    batch: async batch => {
      const entries = batch.comments.map(comment => {
        const id = messageId();
        return { ...comment, id, root: id, at: Date.now(), local: true as const };
      });
      update({ ...state, messages: [...state.messages, ...entries] });
      return entries;
    },
    comment: async q => {
      const m = { ...q, root: q.root ?? q.id, at: Date.now(), local: true as const };
      update({ ...state, messages: [...state.messages, m] });
      return m;
    },
  };
  display({ session: '', report, ...state }, bridge);
}

async function browser() {
  async function call<T>(path: string, input?: unknown): Promise<T> {
    const response = await fetch(
      path,
      input === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input),
          }
    );
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Review server unavailable.');
    return data;
  }
  display(await call('data'), {
    mode: 'browser',
    open,
    state: () => call('state'),
    comment: q => call('comment', q),
    batch: batch => call('batch', batch),
    save: (progress, previous) => call('progress', { ...progress, previous }),
  });
}

try {
  const boot = JSON.parse(document.getElementById('boot')!.textContent!);
  if (boot.web) browser().catch(err => failure(err, () => location.reload()));
  else portable(boot.report);
} catch (err) {
  failure(err);
}
