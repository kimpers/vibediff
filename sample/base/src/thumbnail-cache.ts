type Renderer = (id: string) => Promise<string>;

export class ThumbnailCache {
  private images = new Map<string, string>();
  private versions = new Map<string, number>();

  private render: Renderer;

  constructor(render: Renderer) {
    this.render = render;
  }

  async get(id: string) {
    const hit = this.images.get(id);
    if (hit !== undefined) return hit;

    const version = this.versions.get(id);
    const image = await this.render(id);
    if (this.versions.get(id) === version) {
      this.images.set(id, image);
    }
    return image;
  }

  evict(id: string) {
    this.images.delete(id);
    const version = this.versions.get(id) ?? 0;
    this.versions.set(id, version + 1);
  }
}
