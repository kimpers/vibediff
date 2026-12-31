import type { ThumbnailCache } from './thumbnail-cache.ts';

export function onAssetChange(cache: ThumbnailCache) {
  return (event: { assetId: string }) => {
    cache.invalidate(event.assetId);
  };
}
