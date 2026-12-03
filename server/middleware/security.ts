import type { NextFunction, Request, Response } from 'express';

/**
 * Applies defensive HTTP security headers compatible with embedded preview iframes
 * (intentionally avoids X-Frame-Options so AI Studio preview framing works smoothly).
 */
export function securityHeadersMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  next();
}

/**
 * Prevents intermediate proxies or browsers from caching dynamic market/advisory API payloads.
 */
export function apiNoStoreMiddleware(_req: Request, res: Response, next: NextFunction): void {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  next();
}

/**
 * Sanitizes Express JSON parse errors and unexpected server faults into clean JSON responses
 * without leaking internal stack traces or HTML error pages.
 */
export function apiErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  const maybeErr = err as { status?: number; type?: string; message?: string } | null;
  if (maybeErr?.type === 'entity.parse.failed' || maybeErr?.status === 400) {
    res.status(400).json({
      error: 'Malformed JSON request payload.',
    });
    return;
  }

  if (maybeErr?.type === 'entity.too.large' || maybeErr?.status === 413) {
    res.status(413).json({
      error: 'Request payload exceeds maximum allowed size.',
    });
    return;
  }

  console.error('[API Error]', err);
  res.status(500).json({
    error: 'An unexpected server error occurred while processing the request.',
  });
}
