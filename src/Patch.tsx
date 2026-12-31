import { Fragment, type ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Columns2,
  FileCode2,
  List,
  MessageCircle,
  Plus,
  WrapText,
} from 'lucide-preact';
import { selectionRows, type Range } from './selection';
import type { PatchRow } from './engine/snapshot';

export function Stats({ item }: { item: { added: number; removed: number } }) {
  return (
    <span class="stats">
      <span>+{item.added}</span>
      <span>−{item.removed}</span>
    </span>
  );
}

// Align replacement blocks without renumbering the original unified patch.
function align(rows: Row[]) {
  const pairs: [number | null, number | null][] = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].old && rows[i].new) {
      pairs.push([i, i]);
      i++;
      continue;
    }
    const before = i;
    while (i < rows.length && !rows[i].new && (i === before || !rows[i].hunk)) i++;
    const after = i;
    while (i < rows.length && !rows[i].old && (i === before || !rows[i].hunk)) i++;
    for (let j = 0; j < Math.max(after - before, i - after); j++) {
      pairs.push([before + j < after ? before + j : null, after + j < i ? after + j : null]);
    }
  }
  return pairs;
}

type Row = PatchRow & { html?: string };

type Props<Id extends string> = {
  item: { id: Id; path: string; kind: string; rows: Row[]; added: number; removed: number };
  current?: { range: Range<Id>; text: string };
  target?: { file: Id; range?: Range<Id>; action?: string };
  draft: (id: Id, range?: Range<Id>, text?: string) => void;
  notes: number;
  attachment: (end: number) => ComponentChildren;
  composer: (range: Range<Id>, close: () => void) => ComponentChildren;
  risks?: (index: number) => { label: string; open: () => void }[] | undefined;
  decoration?: (index: number, side?: 'old' | 'new') => ComponentChildren;
  revised?: Set<number>;
  code?: (text: string) => ComponentChildren;
  defer?: boolean;
};

export function Patch<Id extends string>({
  item,
  current,
  target,
  draft,
  notes,
  attachment,
  composer,
  risks,
  decoration,
  revised,
  code,
  defer,
}: Props<Id>) {
  type Selection = Range<Id>;
  const { id, rows } = item;
  const [open, setOpen] = useState(item.kind === 'Critical' || !!current);
  const [split, setSplit] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [marked, setMarked] = useState<Selection | undefined>();
  const [drag, setDrag] = useState<Selection | undefined>();
  const anchor = useRef<number | null>(null);
  const column = useRef<Selection['side']>(undefined);
  const down = useRef<number | null>(null);
  const active = drag ?? marked ?? current?.range;
  const highlighted = active && new Set(selectionRows(rows, active));
  const firstOld = split ? rows.findIndex(row => row.old !== null) : 0;
  const firstNew = split ? rows.findIndex(row => row.new !== null) : 0;
  const grid = useRef<HTMLDivElement>(null);
  // Keep critical patches expanded in a long Story without creating all of
  // their token elements up front. Mount once as the reader approaches, or
  // immediately on a direct link. An active selection is never unmounted.
  const [ready, reveal] = useState(!defer || item.kind !== 'Critical' || !!current);
  useLayoutEffect(() => {
    if (ready || !open) return;
    if (target?.file === id || !window.IntersectionObserver) {
      reveal(true);
      return;
    }
    const node = grid.current!;
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) reveal(true);
      },
      { root: node.closest('.reader'), rootMargin: '1300px 0px' }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ready, open, target]);

  useLayoutEffect(() => {
    setMarked(undefined);
    if (!target?.range || target.file !== id) return;
    setOpen(true);
    if (target.action === 'ask') {
      draft(id, target.range, current?.text);
    } else setMarked(target.range);
  }, [target]);

  function range(a: number, b: number): Selection {
    const col = column.current;
    const side = col && rows[a][col] && rows[b][col] ? col : undefined;
    return { file: id, side, start: Math.min(a, b), end: Math.max(a, b) };
  }
  function select(index: number, extend: boolean) {
    if (!extend || anchor.current === null) anchor.current = index;
    setMarked(undefined);
    draft(id, range(anchor.current, index), current?.text);
  }
  function indexAt(x: number, y: number) {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-row]');
    return hit && grid.current?.contains(hit) ? Number(hit.dataset.row) : null;
  }
  function start(e: PointerEvent, index: number, side: Selection['side']) {
    if (e.button !== 0 || !e.isPrimary) return;
    if (e.pointerType === 'touch' && !(e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    down.current = index;
    column.current = side;
    if (!e.shiftKey || anchor.current === null) anchor.current = index;
    grid.current?.setPointerCapture(e.pointerId);
    setDrag(range(anchor.current, index));
  }
  function finish(e: PointerEvent) {
    if (down.current === null) return;
    select(indexAt(e.clientX, e.clientY) ?? down.current, true);
    down.current = null;
    setDrag(undefined);
  }
  function keys(e: KeyboardEvent, index: number) {
    if (e.key === 'Escape') {
      setDrag(undefined);
      anchor.current = null;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const delta = e.key === 'ArrowDown' ? 1 : -1;
    let next = index + delta;
    const side = column.current;
    while (side && rows[next] && !rows[next][side]) next += delta;
    if (!rows[next]) return;
    if (e.shiftKey) {
      anchor.current ??= index;
      setDrag(range(anchor.current, next));
    } else {
      anchor.current = next;
      setDrag(undefined);
    }
    const selector = side ? '[data-' + side + '="' + rows[next][side] + '"]' : '[data-row="' + next + '"]';
    grid.current?.querySelector<HTMLButtonElement>(selector + ' button')?.focus();
  }
  function line(index: number | null, side?: 'old' | 'new') {
    if (index === null) return <div class="line empty" />;
    const row = rows[index];
    const selected = highlighted?.has(row) && (!side || !active?.side || side === active.side);
    const findings = !side || side === (row.new ? 'new' : 'old') ? risks?.(index) : undefined;
    const style = !row.old ? ' added' : !row.new ? ' removed' : '';
    return (
      <div
        class={'line' + style + (selected ? ' selected' : '') + (findings?.length ? ' risk-line' : '')}
        data-row={index}
        data-revised={revised?.has(index) || undefined}
        data-old={side === 'new' ? null : row.old}
        data-new={side === 'old' ? null : row.new}
        onPointerDown={e => start(e, index, side)}
        onClick={e => {
          if (
            e instanceof PointerEvent &&
            e.pointerType === 'touch' &&
            !(e.target as HTMLElement).closest('button')
          ) {
            column.current = side;
            select(index, e.shiftKey);
          }
        }}
      >
        <button
          type="button"
          class="gutter"
          tabIndex={index === (side === 'old' ? firstOld : firstNew) ? 0 : -1}
          aria-label={'Comment on ' + (side !== 'old' && row.new ? 'line ' + row.new : 'old line ' + row.old)}
          aria-pressed={!!selected}
          onKeyDown={e => {
            column.current = side;
            keys(e, index);
          }}
          onClick={e => {
            if (e.detail === 0) {
              column.current = side;
              select(index, e.shiftKey || !!drag);
              setDrag(undefined);
            }
          }}
        >
          <Plus size={13} />
          {side ? (
            <span>{row[side]}</span>
          ) : (
            <>
              <span>{row.old}</span>
              <span>{row.new}</span>
            </>
          )}
          <b>{!row.old ? '+' : !row.new ? '−' : ' '}</b>
        </button>
        {code ? <code>{code(row.text)}</code> : <code dangerouslySetInnerHTML={{ __html: row.html || ' ' }} />}
        {decoration?.(index, side)}
        {row.noNewline && (
          <span class="eof" title="No newline at end of file">
            ↵̸
          </span>
        )}
        {findings?.map((special, i) => (
          <button
            key={i}
            class="line-risk"
            title={special.label}
            aria-label={special.label}
            onPointerDown={e => e.stopPropagation()}
            onClick={e => {
              e.stopPropagation();
              special.open();
            }}
          >
            <AlertTriangle size={13} />
          </button>
        ))}
      </div>
    );
  }
  function attached(...indices: (number | null)[]) {
    return (
      <>
        {[...new Set(indices)].map(i => i !== null && attachment(i))}
        {current &&
          indices.includes(current.range.end) &&
          composer(current.range, () => {
            draft(id);
            anchor.current = null;
          })}
      </>
    );
  }
  function hunk(index: number) {
    const text = rows[index].hunk;
    return text && <div class="patch-hunk">{text}</div>;
  }

  return (
    <div class={'diff' + (open ? ' expanded' : '')} data-diff={id}>
      <div class="diff-head">
        <button
          class="diff-toggle"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          title={(open ? 'Collapse ' : 'Expand ') + item.path}
        >
          {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          <FileCode2 class="file-symbol" size={15} />
          <span>{item.path}</span>
          <Stats item={item} />
          {!open && <span class="expand-label">View diff</span>}
          {!!notes && (
            <span class="note-count">
              <MessageCircle size={13} />
              {notes}
            </span>
          )}
        </button>
        {open && (
          <div class="diff-tools">
            {!!item.removed && (
              <button
                class="icon-btn"
                aria-label={split ? 'Unified diff' : 'Split diff'}
                title={split ? 'Unified diff' : 'Split diff'}
                onClick={() => setSplit(!split)}
              >
                {split ? <List /> : <Columns2 />}
              </button>
            )}
            <button
              class="icon-btn"
              aria-pressed={wrap}
              aria-label="Wrap lines"
              title="Wrap lines"
              onClick={() => setWrap(!wrap)}
            >
              <WrapText />
            </button>
          </div>
        )}
      </div>
      {open && (
        <>
          <div class="diff-hint">
            <MessageCircle size={12} />
            Select a line or drag the numbers to comment<span> · Shift-click for a range</span>
          </div>
          <div
            ref={grid}
            onFocusIn={e => {
              if (marked && (e.target as Element).closest('.composer')) setMarked(undefined);
            }}
            class={'patch' + (split ? ' split' : '') + (wrap ? '' : ' nowrap')}
            onPointerMove={e => {
              if (down.current === null || anchor.current === null) return;
              const end = indexAt(e.clientX, e.clientY);
              if (end !== null) setDrag(range(anchor.current, end));
            }}
            onPointerUp={finish}
            onPointerCancel={() => {
              down.current = null;
              setDrag(undefined);
            }}
          >
            {!ready ? (
              <div aria-hidden="true" style={{ height: rows.length * 1.78 + 'em' }} />
            ) : split ? (
              align(rows).map(([left, right], i) => (
                <Fragment key={i}>
                  {hunk(left ?? right!)}
                  <div class="pair">
                    {line(left, 'old')}
                    {line(right, 'new')}
                  </div>
                  {attached(left, right)}
                </Fragment>
              ))
            ) : (
              rows.map((_, index) => (
                <Fragment key={index}>
                  {hunk(index)}
                  {line(index)}
                  {attached(index)}
                </Fragment>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
