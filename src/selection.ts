export type Range<Id extends string = string> = {
  file: Id;
  start: number;
  end: number;
  side?: 'old' | 'new';
};
type Row = { old: number | null; new: number | null; text: string };

// Keep the selection composer and the harness in agreement about which
// review actions request edits, including on a remote checkout.
export const commentRules = {
  kinds: ['Question', 'Suggestion', 'Request change', 'Write test'] as const,
  maxLength: 8000,
  batchSize: 30,
  requestsEdits: ({ kind }: { kind: string }) => kind === 'Request change' || kind === 'Write test',
};

export function selectionRows<R extends Row>(rows: R[], { start, end, side }: Range) {
  return rows.slice(start, end + 1).filter(row => !side || row[side] !== null);
}

export function label(rows: Row[], { start, end, side }: Range) {
  const at = (row: Row) => (row.new && !(side === 'old' && row.old) ? 'L' + row.new : 'old L' + row.old);
  return at(rows[start]) + (start === end ? '' : '–' + at(rows[end]));
}

export function quote(rows: Row[], range: Range) {
  return selectionRows(rows, range)
    .map(r => [r.old ?? '', r.new ?? '', r.old === null ? '+' : r.new === null ? '-' : ' ', r.text].join('\t'))
    .join('\n');
}
