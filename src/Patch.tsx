import { Fragment, type ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Columns2,
  FileCode2,
  FoldVertical,
  List,
  MessageCircle,
  Plus,
  UnfoldVertical,
  WrapText,
} from 'lucide-preact';
import { label, selectionRows, type Range } from './selection';
import type { PatchFile, PatchRow } from './engine/snapshot';

export function Stats({ item }: { item: { added: number; removed: number } }) {
  return (
    <span class="stats">
      <span>+{item.added}</span>
      <span>−{item.removed}</span>
    </span>
  );
}

// Align replacement blocks without renumbering the original unified patch.
function align(rows: PatchRow[]) {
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

type Props = {
  item: PatchFile & { kind: string };
  current?: Range;
  target?: { file: string; range?: Range; action?: string };
  draft: (range?: Range) => void;
  notes: number;
  attachment: (end: number) => ComponentChildren;
  composer: (range: Range, close: () => void) => ComponentChildren;
  risks?: (index: number) => { label: string; open: () => void }[] | undefined;
  decoration?: (index: number, side?: 'old' | 'new') => ComponentChildren;
  revised?: Set<number>;
  pinned: Pick<Range, 'start' | 'end'>[];
  code: (text: string, changes?: [number, number][]) => ComponentChildren;
  defer?: boolean;
};

export function Patch({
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
  pinned,
  code,
  defer,
}: Props) {
  const { id, rows } = item;
  const [open, setOpen] = useState(item.kind === 'Critical' || !!current);
  const [split, setSplit] = useState(false);
  const [wrap, setWrap] = useState(true);
  const [folded, fold] = useState(new Set<number>());
  const [marked, setMarked] = useState<Range | undefined>();
  const [drag, setDrag] = useState<Range | undefined>();
  const anchor = useRef<number | null>(null);
  const column = useRef<Range['side']>(undefined);
  const down = useRef<number | null>(null);
  const active = drag ?? marked ?? current;
  const highlighted = active && new Set(selectionRows(rows, active));
  // Masks always use original patch indices. Protect review evidence and
  // reveal the entire selection, including a range spanning a closed fold.
  const protect = [...pinned, current, marked];
  const folds = (item.structure?.folds ?? []).filter(({ start, end }) => {
    if (protect.some(r => r && r.start <= end && start <= r.end)) return false;
    if (revised?.size) for (let i = start; i <= end; i++) if (revised.has(i)) return false;
    return true;
  });
  const hidden = new Map<number, (typeof folds)[number]>();
  for (const block of folds) {
    if (folded.has(block.start)) for (let i = block.start; i <= block.end; i++) hidden.set(i, block);
  }
  const firstOld = rows.findIndex((row, i) => !hidden.has(i) && (!split || row.old !== null));
  const firstNew = split ? rows.findIndex((row, i) => !hidden.has(i) && row.new !== null) : firstOld;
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
      draft(target.range);
    } else setMarked(target.range);
  }, [target]);

  function range(a: number, b: number): Range {
    const col = column.current;
    const side = col && rows[a][col] && rows[b][col] ? col : undefined;
    return { file: id, side, start: Math.min(a, b), end: Math.max(a, b) };
  }
  function select(index: number, extend: boolean) {
    if (!extend || anchor.current === null) anchor.current = index;
    setMarked(undefined);
    draft(range(anchor.current, index));
  }
  function indexAt(x: number, y: number) {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-row]');
    return hit && grid.current?.contains(hit) ? Number(hit.dataset.row) : null;
  }
  function start(e: PointerEvent, index: number, side: Range['side']) {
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
    while (rows[next] && (hidden.has(next) || (side && !rows[next][side]))) next += delta;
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
    if (index === null || hidden.has(index)) return <div class="line empty" />;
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
        <code>{code(row.text, item.structure?.highlights[index])}</code>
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
          indices.includes(current.end) &&
          composer(current, () => {
            draft();
            anchor.current = null;
          })}
      </>
    );
  }
  function hunk(index: number) {
    const text = rows[index].hunk;
    return text && <div class="patch-hunk">{text}</div>;
  }
  function expand(index: number | null) {
    const block = index === null ? undefined : hidden.get(index);
    if (!block || block.start !== index) return null;
    return (
      <button
        class="expand-block"
        onClick={() => {
          const next = new Set(folded);
          next.delete(block.start);
          fold(next);
        }}
      >
        <UnfoldVertical size={14} /> Expand {block.label.toLowerCase()} · {label(rows, { file: id, ...block })} ·{' '}
        {block.end - block.start + 1} rows
      </button>
    );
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
            {folds.length > 0 && (
              <button
                class="fold-toggle"
                aria-label={hidden.size ? 'Show all lines' : 'Fold regions'}
                title={hidden.size ? 'Show all lines' : 'Fold code regions suggested by diffr'}
                onClick={() => fold(new Set(hidden.size ? [] : folds.map(f => f.start)))}
              >
                {hidden.size ? <UnfoldVertical size={14} /> : <FoldVertical size={14} />}
                {hidden.size ? 'Unfold' : 'Fold'}
              </button>
            )}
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
                  {expand(left)}
                  {right !== left && expand(right)}
                  {((left !== null && !hidden.has(left)) || (right !== null && !hidden.has(right))) && (
                    <div class="pair">
                      {line(left, 'old')}
                      {line(right, 'new')}
                    </div>
                  )}
                  {attached(left, right)}
                </Fragment>
              ))
            ) : (
              rows.map((_, index) => (
                <Fragment key={index}>
                  {hunk(index)}
                  {hidden.has(index) ? expand(index) : line(index)}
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
