import { NextFunction, Request, Response } from 'express';

// In-memory cache for the public catalog endpoints.
//
// Why: Neon's free plan caps network transfer (data leaving the DB) at 5 GB a
// month, and every page view of the public web asked the DB for the whole
// catalog several times (Home alone fires ~5 catalog requests). The catalog only
// changes when Melosa edits it from the admin, so the backend keeps the result
// in memory and serves it from there: N visits within the TTL cost one query.
//
// Render runs a single instance, so a process-local Map is enough (no Redis).
// A restart/redeploy simply starts with an empty cache.

const TTL_MS = 10 * 60 * 1000;

type Entry = { expiresAt: number; value: Promise<unknown> };
const entries = new Map<string, Entry>();

// Returns the cached value for `key`, or runs `load` and caches its result.
// The promise itself is cached, so simultaneous misses (several visitors, or the
// Home page's parallel requests) share one DB round-trip instead of each
// querying. A failed load is dropped so the next request retries.
export function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = entries.get(key);
  if (hit && hit.expiresAt > now) return hit.value as Promise<T>;

  const entry: Entry = { expiresAt: now + TTL_MS, value: load() };
  entries.set(key, entry);
  entry.value.catch(() => {
    // Only drop our own entry: an invalidation may already have replaced it.
    if (entries.get(key) === entry) entries.delete(key);
  });
  return entry.value as Promise<T>;
}

export function invalidatePublicCache() {
  entries.clear();
}

// Any successful write (admin catalog edits, settings, orders...) empties the
// cache, so a change made from the admin shows up on the web right away instead
// of after the TTL. Clearing on every write is deliberately coarse: writes are
// rare next to page views, and it can't miss a catalog route added later.
// Not covered: scripts that write to the DB directly (seeds, rebuilds) — those
// show up after at most TTL_MS, or immediately after a Render restart.
export function invalidateOnWrite(req: Request, res: Response, next: NextFunction) {
  if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') {
    res.on('finish', () => {
      if (res.statusCode < 400) invalidatePublicCache();
    });
  }
  next();
}
