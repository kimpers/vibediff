import { useState } from 'preact/hooks';
import { ArrowUpRight, Trash2 } from 'lucide-preact';
import type { Draft, Report } from '../engine/session';
import { commentRules, label, quote } from '../selection';
import { CopyText } from './Evidence';

export function messageId() {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(n => n.toString(16).padStart(2, '0')).join('');
}
export type LocalDraft = Draft & { key: string };

export function CommentKind({
  kind,
  set,
  disabled,
}: {
  kind: Draft['kind'];
  set: (kind: Draft['kind']) => void;
  disabled: boolean;
}) {
  return (
    <select
      class="comment-kind"
      aria-label="Comment type"
      disabled={disabled}
      value={kind}
      onChange={e => set(e.currentTarget.value as Draft['kind'])}
    >
      {commentRules.kinds.map(s => (
        <option key={s}>{s}</option>
      ))}
    </select>
  );
}

export function ReviewDrafts({
  drafts,
  report,
  thread,
  change,
  close,
  send,
  busy,
}: {
  drafts: LocalDraft[];
  report: Report;
  thread?: string;
  change: (drafts: LocalDraft[]) => void;
  close: () => void;
  send: () => Promise<void>;
  busy: boolean;
}) {
  const [error, fail] = useState('');
  const edits = drafts.some(commentRules.requestsEdits);
  function update(i: number, draft: Partial<Draft>) {
    change(drafts.map((d, j) => (i === j ? { ...d, ...draft } : d)));
    fail('');
  }
  return (
    <div class="review-drafts">
      <h2>
        {drafts.length} {drafts.length === 1 ? 'comment' : 'comments'}
      </h2>
      <p>
        {thread ? (
          <>
            Send the selected lines and comments to <strong>{thread}</strong> in one turn. Each reply appears on
            its own lines.
          </>
        ) : (
          'Save these notes locally or copy a request to use elsewhere. Nothing will be sent.'
        )}
      </p>
      {drafts.map(({ key, range, question, kind }, i) => {
        const file = report.files.find(f => f.id === range.file)!;
        const where = file.path + ' · ' + label(file.rows, range);
        const code = quote(file.rows, range);
        return (
          <div class="review-item" key={key}>
            <div>
              <CommentKind kind={kind} set={kind => update(i, { kind })} disabled={busy} />
              <span class="spacer" />
              <CopyText what={'comment ' + (i + 1)} text={[kind + ' · ' + where, code, question].join('\n')} />
              <button
                class="icon-btn"
                aria-label={'Remove comment ' + (i + 1)}
                disabled={busy}
                onClick={() => {
                  change(drafts.filter((_, j) => i !== j));
                  if (drafts.length === 1) close();
                  fail('');
                }}
              >
                <Trash2 />
              </button>
            </div>
            <details>
              <summary>{where}</summary>
              <pre>{code}</pre>
            </details>
            <textarea
              value={question}
              rows={kind === 'Write test' ? 6 : 3}
              maxLength={commentRules.maxLength}
              disabled={busy}
              aria-label={'Draft comment ' + (i + 1)}
              onInput={e => update(i, { question: e.currentTarget.value })}
            />
            {question.length > commentRules.maxLength && (
              <p role="alert">Shorten this comment to {commentRules.maxLength} characters.</p>
            )}
          </div>
        );
      })}
      {thread &&
        (edits ? (
          <p class="capture-warning">
            Submitting asks T3 to edit{' '}
            {report.source === 'local' ? 'the reviewed checkout' : 'a checkout confirmed in the thread'} for items
            marked Request change or Write test. Other comments are discussion only.
          </p>
        ) : (
          <p>Discussion only. No edits requested.</p>
        ))}
      {error && (
        <p class="warning" role="alert">
          {error}
        </p>
      )}
      <div class="modal-actions">
        <button class="secondary" onClick={close} disabled={busy}>
          Keep reviewing
        </button>
        <button
          class="primary"
          disabled={
            busy ||
            !drafts.length ||
            drafts.some(d => !d.question.trim() || d.question.length > commentRules.maxLength)
          }
          onClick={() => {
            fail('');
            void send().catch(error =>
              fail(error instanceof Error ? error.message : 'Check the thread before retrying.')
            );
          }}
        >
          {busy
            ? 'Submitting…'
            : thread
              ? edits
                ? 'Submit review & request edits'
                : 'Submit review'
              : 'Save notes'}
          <ArrowUpRight />
        </button>
      </div>
    </div>
  );
}
