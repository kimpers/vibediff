import { SingleFlight } from './single-flight.ts';

type Renderer = (id: string) => Promise<string>;

export class ThumbnailCache {
  private images = new Map<string, string>();

  private render: Renderer;
  private flights: SingleFlight<string, string>;

  constructor(render: Renderer, flights: SingleFlight<string, string>) {
    this.render = render;
    this.flights = flights;
  }

  async get(id: string) {
    const hit = this.images.get(id);
    if (hit !== undefined) return hit;

    return this.flights.run(id, async () => {
      const image = await this.render(id);
      this.images.set(id, image);
      return image;
    });
  }

  invalidate(id: string) {
    this.images.delete(id);
    this.flights.forget(id);
  }
}
