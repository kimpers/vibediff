export class SingleFlight<K, V> {
  private active = new Map<K, Promise<V>>();

  run(key: K, work: () => Promise<V>): Promise<V> {
    const pending = this.active.get(key);
    if (pending) return pending;

    const shared = work().finally(() => {
      if (this.active.get(key) === shared) {
        this.active.delete(key);
      }
    });
    this.active.set(key, shared);
    return shared;
  }

  forget(key: K) {
    this.active.delete(key);
  }
}
