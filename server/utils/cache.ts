interface CacheRecord<T> {
  value: T;
  expiresAt: number;
}

export interface CacheLoadOptions<V> {
  ttlMs?: number;
  forceRefresh?: boolean;
  shouldCache?: (value: V) => boolean;
}

/**
 * Bounded LRU-style TTL cache with single-flight in-progress promise deduplication.
 * Prevents upstream API cache stampedes during concurrent startup/refresh bursts
 * and caps memory growth across arbitrary symbol queries.
 */
export class BoundedTtlCache<T = unknown> {
  private readonly store = new Map<string, CacheRecord<T>>();
  private readonly inflight = new Map<string, Promise<T>>();
  private readonly defaultTtlMs: number;
  private readonly maxEntries: number;
  private generation = 0;

  constructor(defaultTtlMs: number, maxEntries = 500) {
    this.defaultTtlMs = Math.max(1000, defaultTtlMs);
    this.maxEntries = Math.max(10, maxEntries);
  }

  get<V extends T = T>(key: string): V | null {
    const hit = this.store.get(key);
    if (!hit) return null;
    if (Date.now() > hit.expiresAt) {
      this.store.delete(key);
      return null;
    }
    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, hit);
    return hit.value as V;
  }

  set<V extends T = T>(key: string, value: V, customTtlMs?: number): void {
    const ttl = Math.max(1000, customTtlMs ?? this.defaultTtlMs);
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttl,
    });
    this.evictIfNeeded();
  }

  private evictIfNeeded(): void {
    if (this.store.size <= this.maxEntries) return;
    const now = Date.now();
    for (const [k, rec] of this.store.entries()) {
      if (now > rec.expiresAt) {
        this.store.delete(k);
      }
    }
    while (this.store.size > this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }

  async getOrLoad<V extends T = T>(
    key: string,
    loader: () => Promise<V>,
    opts?: CacheLoadOptions<V>
  ): Promise<V> {
    const forceRefresh = opts?.forceRefresh === true;
    if (!forceRefresh) {
      const cached = this.get<V>(key);
      if (cached !== null) return cached;

      const existing = this.inflight.get(key);
      if (existing) {
        return existing as Promise<V>;
      }
    }

    const startGen = this.generation;
    const pending = loader()
      .then((val) => {
        const shouldCache = opts?.shouldCache
          ? opts.shouldCache(val)
          : val !== null && val !== undefined;
        if (shouldCache && this.generation === startGen) {
          this.set(key, val, opts?.ttlMs);
        }
        return val;
      })
      .finally(() => {
        if (this.inflight.get(key) === pending) {
          this.inflight.delete(key);
        }
      });

    this.inflight.set(key, pending);
    return pending;
  }

  clear(): void {
    this.generation += 1;
    this.store.clear();
    this.inflight.clear();
  }

  stats(): { entries: number; ttlSeconds: number; inflight: number } {
    const now = Date.now();
    for (const [k, rec] of this.store.entries()) {
      if (now > rec.expiresAt) {
        this.store.delete(k);
      }
    }
    return {
      entries: this.store.size,
      ttlSeconds: Math.round(this.defaultTtlMs / 1000),
      inflight: this.inflight.size,
    };
  }
}
