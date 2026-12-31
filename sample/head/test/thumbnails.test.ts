import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../src/service.ts';
import { controlledRenderer } from './renderer.ts';

test('shares one render for concurrent reads of the same asset', async () => {
  const { jobs, render } = controlledRenderer();
  const service = createService(render);
  const a = service.thumbnail('fox');
  const b = service.thumbnail('fox');
  assert.equal(jobs.length, 1);
  jobs[0].resolve('orange');
  assert.equal(await a, 'orange');
  assert.equal(await b, 'orange');
});

test('renders different asset IDs independently', async () => {
  const { jobs, render } = controlledRenderer();
  const service = createService(render);
  const a = service.thumbnail('fox');
  const b = service.thumbnail('owl');
  assert.deepEqual(jobs.map(j => j.id), ['fox', 'owl']);
  jobs[1].resolve('grey');
  jobs[0].resolve('orange');
  assert.equal(await a, 'orange');
  assert.equal(await b, 'grey');
});

test('allows a retry after the renderer rejects', async () => {
  const { jobs, render } = controlledRenderer();
  const service = createService(render);
  const first = service.thumbnail('fox');
  jobs[0].reject(new Error('offline'));
  await assert.rejects(first, /offline/);
  const retry = service.thumbnail('fox');
  assert.equal(jobs.length, 2);
  jobs[1].resolve('orange');
  assert.equal(await retry, 'orange');
});

test('starts a new render after an asset changes', async () => {
  const { jobs, render } = controlledRenderer();
  const service = createService(render);
  const old = service.thumbnail('fox');
  service.changed({ assetId: 'fox' });
  const fresh = service.thumbnail('fox');
  assert.equal(jobs.length, 2);
  jobs[0].resolve('orange');
  jobs[1].resolve('white');
  await old;
  assert.equal(await fresh, 'white');
});
