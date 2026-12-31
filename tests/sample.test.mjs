import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay } from '../sample/replay.ts';

test('the review fixture exposes a stale read only when the older job finishes last', async () => {
  assert.deepEqual(await replay(false), { base: 'white', head: 'white' });
  assert.deepEqual(await replay(true), { base: 'white', head: 'orange' });
});
