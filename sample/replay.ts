import { createService as before } from './base/src/service.ts';
import { createService as after } from './head/src/service.ts';
import { controlledRenderer } from './head/test/renderer.ts';

// Outside the sample PR. Release promises in a fixed order, without timers.
export async function replay(freshFirst: boolean) {
  async function readBack(createService: typeof before) {
    const { jobs, render } = controlledRenderer();
    const service = createService(render);
    const old = service.thumbnail('fox');
    service.changed({ assetId: 'fox' });
    const fresh = service.thumbnail('fox');
    if (freshFirst) {
      jobs[1].resolve('white');
      await fresh;
      jobs[0].resolve('orange');
      await old;
    } else {
      jobs[0].resolve('orange');
      await old;
      jobs[1].resolve('white');
      await fresh;
    }
    return service.thumbnail('fox');
  }

  return { base: await readBack(before), head: await readBack(after) };
}
