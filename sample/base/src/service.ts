import { ThumbnailCache } from './thumbnail-cache.ts';
import { onAssetChange } from './events.ts';

export function createService(
  render: (id: string) => Promise<string>,
) {
  const cache = new ThumbnailCache(render);
  return {
    thumbnail: (id: string) => cache.get(id),
    changed: onAssetChange(cache),
  };
}
