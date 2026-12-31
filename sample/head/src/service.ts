import { SingleFlight } from './single-flight.ts';
import { ThumbnailCache } from './thumbnail-cache.ts';
import { onAssetChange } from './events.ts';

export function createService(
  render: (id: string) => Promise<string>,
) {
  const cache = new ThumbnailCache(render, new SingleFlight());
  return {
    thumbnail: (id: string) => cache.get(id),
    changed: onAssetChange(cache),
  };
}
