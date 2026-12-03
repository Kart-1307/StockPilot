import type { NextFunction, Request, Response } from 'express';

interface Bucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  keyPrefix?: string;
  maxBuckets?: number;
  skip?: (req: Request) => boolean;
}

export function createRateLimiter(
  windowMs: number,
  maxRequests: number,
  options?: RateLimiterOptions
) {
  const buckets = new Map<string, Bucket>();
  const keyPrefix = options?.keyPrefix ?? 'global';
  const maxBuckets = Math.max(100, options?.maxBuckets ?? 5000);

  // Periodic cleanup to avoid unbounded memory growth
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (now >= bucket.resetAt) buckets.delete(key);
    }
  }, Math.max(windowMs, 30_000));
  timer.unref();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (options?.skip?.(req)) {
      next();
      return;
    }

    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || now >= existing.resetAt) {
      if (!existing && buckets.size >= maxBuckets) {
        const oldestKey = buckets.keys().next().value;
        if (oldestKey !== undefined) buckets.delete(oldestKey);
      }
      buckets.set(key, { count: 1, resetAt: now + windowMs });
      res.setHeader('X-RateLimit-Limit', String(maxRequests));
      res.setHeader('X-RateLimit-Remaining', String(maxRequests - 1));
      next();
      return;
    }

    if (existing.count >= maxRequests) {
      const retryAfterSec = Math.ceil((existing.resetAt - now) / 1000);
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: 'Rate limit exceeded. Please wait before issuing additional requests.',
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    existing.count += 1;
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, maxRequests - existing.count)));
    next();
  };
}
