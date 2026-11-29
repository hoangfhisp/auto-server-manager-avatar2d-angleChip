/**
 * InMemoryAnalyticsCache (Application Layer - Cache)
 * Bounded in-memory TTL cache (default 60s) with prefix invalidation,
 * in-flight request coalescing, and unref'd periodic cleanup.
 */
class InMemoryAnalyticsCache {
  constructor({ defaultTtlMs = 60000, maxEntries = 200, cleanupIntervalMs = 60000 } = {}) {
    this.defaultTtlMs = Math.max(1000, Number(defaultTtlMs) || 60000);
    this.maxEntries = Math.max(1, Number(maxEntries) || 200);
    this.store = new Map();
    this.inFlight = new Map();

    this.cleanupTimer = setInterval(() => this._evictExpired(), cleanupIntervalMs);
    if (this.cleanupTimer && typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  get(key) {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    if (!key) return value;
    const ttl = Math.max(1, Number(ttlMs) || this.defaultTtlMs);

    if (!this.store.has(key) && this.store.size >= this.maxEntries) {
      this._evictExpired();
      if (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey !== undefined) {
          this.store.delete(oldestKey);
        }
      }
    }

    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttl
    });
    return value;
  }

  async getOrSet(key, loaderFn, { ttlMs = this.defaultTtlMs, forceRefresh = false } = {}) {
    if (!forceRefresh) {
      const cached = this.get(key);
      if (cached !== null) {
        return cached;
      }
      if (this.inFlight.has(key)) {
        return this.inFlight.get(key);
      }
    }

    const promise = (async () => {
      try {
        const result = await loaderFn();
        this.set(key, result, ttlMs);
        return result;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    if (!forceRefresh) {
      this.inFlight.set(key, promise);
    }
    return promise;
  }

  invalidate(key) {
    return this.store.delete(key);
  }

  invalidatePrefix(prefix) {
    if (!prefix) return 0;
    let removed = 0;
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear() {
    this.store.clear();
    this.inFlight.clear();
  }

  size() {
    return this.store.size;
  }

  _evictExpired() {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(key);
      }
    }
  }

  destroy() {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.clear();
  }
}

module.exports = InMemoryAnalyticsCache;
