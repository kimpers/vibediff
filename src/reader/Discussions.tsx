import { memo } from 'preact/compat';
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  GitFork,
  MessageCircle,
  MessagesSquare,
  Notebook,
  Reply,
  RotateCcw,
  X,
} from 'lucide-preact';
import Prism from 'prismjs';
import 'prismjs/components/prism-typescript.js';
import 'prismjs/components/prism-jsx.js';
import 'prismjs/components/prism-tsx.js';
import 'prismjs/components/prism-rust.js';
import 'prismjs/components/prism-python.js';
import 'prismjs/components/prism-go.js';
import 'prismjs/components/prism-json.js';
import 'prismjs/components/prism-bash.js';
import 'prismjs/components/prism-sql.js';
import 'prismjs/components/prism-yaml.js';
import type { Draft, Exchange, Question, Report } from '../engine/session';
import { CommentKind, messageId } from './Batch';
import type { SymbolMatch } from './Changes';
import { commentRules, label, pending, type Range } from '../selection';
import { Patch } from '../Patch';

type File = Report['files'][number];
type Thread = { root: string; range: Range; entries: Exchange[] };
export type Target = { file: string; range?: Range; root?: string; action?: string };
export function group(messages: Exchange[]) {
  const threads = new Map<string, Thread>();
  for (const m of messages) {
    if (!threads.has(m.root)) threads.set(m.root, { root: m.root, range: m.range, entries: [] });
    threads.get(m.root)!.entries.push(m);
  }
  return [...threads.values()];
}

function syntax(path: string) {
  const language = path.split('.').pop()?.toLowerCase() ?? '';
  const names: Record<string, string> = {
    rs: 'rust',
    py: 'python',
    ts: 'typescript',
    js: 'javascript',
    mjs: 'javascript',
    cjs: 'javascript',
    jsx: 'jsx',
    tsx: 'tsx',
    sh: 'bash',
    bash: 'bash',
    go: 'go',
    json: 'json',
    sql: 'sql',
    html: 'markup',
    css: 'css',
    yaml: 'yaml',
    yml: 'yaml',
  };
  const grammar = Object.hasOwn(names, language) && Prism.languages[names[language]];
  // Only Prism's local tokenizer supplies classes. Source never becomes HTML.
  const memo = new Map<string, (string | Prism.Token)[]>();
  return (text: string, changes?: [number, number][]) => {
    if (!text || text.length > 1800) return text || ' ';
    if (!memo.has(text)) memo.set(text, grammar ? Prism.tokenize(text, grammar) : [text]);
    let offset = 0,
      index = 0;
    // diffr's changed tokens can cross syntax boundaries. Slice the already
    // tokenized text so quotes, comments and exact whitespace survive.
    function emphasize(value: string) {
      if (!changes) return value;
      const start = offset;
      offset += value.length;
      const output = [];
      let cursor = start;
      while (index < changes.length && changes[index][0] < offset) {
        const [lo, hi] = changes[index];
        const a = Math.max(cursor, lo),
          b = Math.min(offset, hi);
        if (b > a) {
          output.push(text.slice(cursor, a), <mark>{text.slice(a, b)}</mark>);
          cursor = b;
        }
        if (hi > offset) break;
        index++;
      }
      output.push(text.slice(cursor, offset));
      return output;
    }
    return memo.get(text)!.map((token, i) =>
      typeof token === 'string' ? (
        emphasize(token)
      ) : (
        <span key={i} class={token.type}>
          {emphasize(tokenText(token))}
        </span>
      )
    );
  };
}
function tokenText(token: Prism.TokenStream): string {
  if (typeof token === 'string') return token;
  return Array.isArray(token) ? token.map(tokenText).join('') : tokenText(token.content);
}

type Compose = {
  file: File;
  thread?: string;
  range: Range;
  root?: string;
  send: (q: Question) => Promise<void>;
  close: () => void;
  draft?: string;
  change?: (text: string) => void;
  stage?: (draft: Draft, open: boolean) => void;
};

function Composer({ file, thread, range, root, send, close, draft, change, stage }: Compose) {
  const [text, edit] = useState(draft ?? '');
  const [kind, classify] = useState<Draft['kind']>('Question');
  const [error, fail] = useState('');
  const [busy, waiting] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const message = useRef<string | null>(null);
  useLayoutEffect(() => {
    message.current = null;
  }, [range.start, range.end, range.side]);
  useLayoutEffect(() => {
    input.current!.focus({ preventScroll: true });
    input.current!.closest('.composer')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [range.end]);
  async function submit(queue = false) {
    if (busy || !text.trim()) return;
    waiting(true);
    fail('');
    message.current ??= messageId();
    try {
      if (stage && (queue || kind !== 'Question')) stage({ kind, question: text.trim(), range }, !queue);
      else await send({ id: message.current, root, question: text.trim(), range });
      close();
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Request failed. Check the discussion before retrying.');
    } finally {
      waiting(false);
    }
  }
  return (
    <div class="composer" role="group" aria-label={root ? 'Follow-up' : 'New discussion'}>
      <div class="compose-top">
        <MessageCircle size={15} />
        <strong>{label(file.rows, range)}</strong>
        {stage && <CommentKind kind={kind} set={classify} disabled={busy} />}
        <button class="icon-btn" aria-label="Cancel comment" onClick={close} disabled={busy}>
          <X />
        </button>
      </div>
      <div class="recipient">
        {thread ? (
          <>
            <MessagesSquare size={15} />
            <span>
              To <strong>{thread}</strong>
            </span>
            <span class="origin-label">Started this review</span>
          </>
        ) : (
          <>
            <Notebook size={15} />
            Local note · no message will be sent
          </>
        )}
      </div>
      <textarea
        ref={input}
        rows={3}
        value={text}
        maxLength={commentRules.maxLength}
        disabled={busy}
        aria-label={root ? 'Reply' : 'Line comment'}
        placeholder={thread ? (root ? 'Ask a follow-up…' : 'Ask why this changed…') : 'Add a review note…'}
        onInput={e => {
          edit(e.currentTarget.value);
          change?.(e.currentTarget.value);
          message.current = null;
        }}
        onKeyDown={e => {
          if (e.key === 'Escape' && !busy) close();
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !e.isComposing) {
            e.preventDefault();
            void submit();
          }
        }}
      />
      {error && (
        <p class="warning" role="alert">
          {error}
        </p>
      )}
      <div class="compose-actions">
        <span>{thread ? 'Includes the selected lines' : 'Private'} · Ctrl / ⌘ + Enter</span>
        <button class="plain-btn" onClick={close} disabled={busy}>
          Cancel
        </button>
        {stage && (
          <button class="secondary" disabled={busy || !text.trim()} onClick={() => submit(true)}>
            Add to review
          </button>
        )}
        <button class="primary" disabled={busy || !text.trim()} onClick={() => submit()}>
          {busy
            ? 'Saving…'
            : kind !== 'Question'
              ? 'Review now'
              : thread
                ? root
                  ? 'Send reply'
                  : 'Send to T3'
                : 'Save note'}
          <ArrowUp />
        </button>
      </div>
    </div>
  );
}

type ConversationProps = Omit<Compose, 'range' | 'close' | 'root'> & {
  topic: Thread;
  resolved: boolean;
  resolve: (id: string) => void;
  target?: Target;
};
function Conversation({ topic, thread, file, send, resolved, resolve, target }: ConversationProps) {
  const { root, range, entries } = topic;
  const [replying, reply] = useState(false);
  const [visible, show] = useState(!resolved);
  useLayoutEffect(() => {
    if (target?.root === root) show(true);
  }, [target]);
  return (
    <div class={'discussion' + (resolved ? ' resolved' : '')} data-discussion={root}>
      <div class="discussion-top">
        <button class="plain-btn" onClick={() => show(!visible)} aria-expanded={visible}>
          {visible ? <ChevronDown /> : <ChevronRight />}
          {label(file.rows, range)} · {resolved ? 'Resolved' : thread ? 'Discussion' : 'Note'}
        </button>
        <button
          class="plain-btn"
          onClick={() => {
            resolve(root);
            show(resolved);
            reply(false);
          }}
        >
          {resolved ? <RotateCcw /> : <Check />}
          {resolved ? 'Reopen' : 'Resolve'}
        </button>
      </div>
      {visible && (
        <>
          {entries.map(m => (
            <div class="exchange" key={m.id}>
              <div class="comment">
                <b class="avatar">Y</b>
                <div>
                  <strong>You{m.kind ? ' · ' + m.kind : ''}</strong>
                  <p>{m.question}</p>
                </div>
              </div>
              {!m.local && (
                <div class="comment">
                  <b class="avatar bot">
                    <MessagesSquare size={15} />
                  </b>
                  <div>
                    <strong>{thread}</strong>
                    <p role="status" class={m.error ? 'warning' : ''}>
                      {m.error || m.answer || 'Waiting for the invoking thread…'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          ))}
          {replying ? (
            <Composer {...{ file, thread, range, root, send }} close={() => reply(false)} />
          ) : (
            !resolved &&
            !entries.some(pending) && (
              <button class="plain-btn reply" onClick={() => reply(true)}>
                <Reply />
                Reply
              </button>
            )
          )}
        </>
      )}
    </div>
  );
}

type DiffProps = {
  file: File;
  thread?: string;
  target?: Target;
  topics?: Thread[];
  defer: boolean;
  resolved: string[];
  resolve: (id: string) => void;
  send: Compose['send'];
  finding: (f: File['findings'][number]) => void;
  stage: NonNullable<Compose['stage']>;
  drafts?: Draft[];
  editDrafts: () => void;
  symbols?: SymbolMatch[];
  inspect: (symbol: SymbolMatch) => void;
  revised?: number[];
};

// Opening a dialog or checking off another chapter must not recreate every
// line and syntax token in an already expanded diff.
export const DiscussionDiff = memo(function DiscussionDiff({
  file,
  thread,
  target,
  defer,
  topics = [],
  resolved,
  resolve,
  send,
  finding,
  stage,
  drafts = [],
  editDrafts,
  symbols,
  inspect,
  revised,
}: DiffProps) {
  const text = useRef('');
  const [draft, setDraft] = useState<Range>();
  const code = useMemo(() => syntax(file.path), [file]);
  const newRows = useMemo(() => revised && new Set(revised), [revised]);
  const locations = useMemo(() => {
    const map = new Map<number, SymbolMatch>();
    for (const symbol of symbols ?? []) {
      const declaration = file.rows.findIndex(r => r[symbol.side] === symbol.definition.line);
      const index = declaration < 0 ? file.rows.findIndex(r => r[symbol.side] === symbol.line) : declaration;
      map.set(index, symbol);
    }
    return map;
  }, [symbols, file]);
  const risks = useMemo(() => {
    const index = new Map<number, File['findings']>();
    for (const note of file.findings) {
      const row = file.rows.findIndex(r => r[note.side] === note.line);
      if (!index.has(row)) index.set(row, []);
      index.get(row)!.push(note);
    }
    return index;
  }, [file]);
  if (!file.rows.length)
    return (
      <div class="metadata">
        <code>{file.path}</code>
        <p>{file.binary ? 'Binary content is unavailable in a text diff.' : 'No text changes.'}</p>
      </div>
    );
  return (
    <Patch
      item={file}
      defer={defer}
      notes={topics.length + drafts.length}
      current={draft}
      target={target}
      code={code}
      revised={newRows}
      pinned={[
        ...topics.map(t => t.range),
        ...drafts.map(d => d.range),
        ...Array.from(risks.keys(), start => ({ start, end: start })),
      ]}
      decoration={(index, side) => {
        const symbol = locations.get(index);
        if (!symbol || (side && symbol.side !== side)) return null;
        return (
          <button
            class="line-symbol"
            aria-label={'Explore ' + (symbol.qualified ?? symbol.name) + ' from diff'}
            title={'Explore callers of ' + (symbol.qualified ?? symbol.name)}
            onPointerDown={e => e.stopPropagation()}
            onClick={e => {
              e.stopPropagation();
              inspect(symbol);
            }}
          >
            <GitFork size={13} />
          </button>
        );
      }}
      draft={range => {
        if (!range) text.current = '';
        setDraft(range);
      }}
      risks={index => risks.get(index)?.map(hit => ({ label: hit.title, open: () => finding(hit) }))}
      attachment={end => (
        <>
          {drafts
            .filter(d => d.range.end === end)
            .map((d, i) => (
              <button key={i} class="queued" onClick={editDrafts}>
                <span>Draft · {d.kind}</span>
                <span>{d.question}</span>
              </button>
            ))}
          {topics
            .filter(t => t.range.end === end)
            .map(topic => (
              <Conversation
                key={topic.root}
                {...{ file, thread, topic, target, resolve, send }}
                resolved={resolved.includes(topic.root)}
              />
            ))}
        </>
      )}
      composer={(range, close) => (
        <Composer
          {...{ file, thread, range, close, send, stage }}
          draft={text.current}
          change={value => {
            text.current = value;
          }}
        />
      )}
    />
  );
});
