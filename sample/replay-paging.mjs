// This runner executes only the two known modules from the bundled example.
// Never substitute another patch or pass a model-supplied shell command.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { patch, side, input } = JSON.parse(readFileSync(0, 'utf8'));
if (
  createHash('sha256').update(patch).digest('hex') !==
    '72eb362ee8bfd786124952a0de1f780b5573a33f89b6666620a436a756d2e9a2' ||
  input !== 'Four items (owl, fox, bee, cat), offset 2, page size 2' ||
  !['old', 'new'].includes(side)
)
  throw new Error('Expected the full final page scenario in sample/paging.diff.');

const folder = mkdtempSync(join(tmpdir(), 'vibediff-paging-'));
try {
  for (const name of ['gallery.ts', 'page.ts']) {
    const body = patch.split('+++ i/src/' + name + '\n')[1].split('diff --git')[0];
    const source = body
      .split('\n')
      .filter(line => line.startsWith(' ') || line.startsWith(side === 'old' ? '-' : '+'))
      .map(line => line.slice(1) + '\n')
      .join('');
    writeFileSync(join(folder, name), source);
  }
  const { gallery } = await import(pathToFileURL(join(folder, 'gallery.ts')));
  const items = ['owl', 'fox', 'bee', 'cat'];
  const read = (start, count) => items.slice(start, start + count);
  console.log(JSON.stringify(gallery(side === 'old' ? items : read, 2)));
} finally {
  rmSync(folder, { recursive: true, force: true });
}
