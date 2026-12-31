import { render } from 'preact';
import type { Batch, Exchange, Progress, Question, ReaderData, State } from '../engine/session';
import { Story } from './Story';

export type Bridge = {
  mode: 'file' | 'browser' | 't3';
  volatile?: boolean;
  comment: (q: Question) => Promise<Exchange>;
  batch: (review: Batch) => Promise<Exchange[]>;
  save: (progress: Progress, previous: Progress) => Promise<{ progress?: Progress } | void>;
  state: () => Promise<State>;
  expand?: () => Promise<void>;
  open: (url: string) => void | Promise<void>;
};

const root = document.getElementById('vibediff')!;
export function display(data: ReaderData, bridge: Bridge) {
  document.title = data.report.title + ' · VibeDiff';
  render(<Story data={data} bridge={bridge} />, root);
}
export function failure(error: unknown, retry?: () => void) {
  render(
    <div class="workspace">
      <section class="startup">
        <h2>Couldn’t load this Story</h2>
        <p>{error instanceof Error ? error.message : String(error)}</p>
        {retry && (
          <button class="secondary" onClick={retry}>
            Try again
          </button>
        )}
      </section>
    </div>,
    root
  );
}
