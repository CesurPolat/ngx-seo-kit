import type { SitemapRouteInput } from './types.js';

export function findDuplicateRoutes(routes: readonly SitemapRouteInput[]): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const input of routes) {
    const path = normalizeRoutePath(typeof input === 'string' ? input : input.path);
    if (seen.has(path)) duplicates.add(path);
    seen.add(path);
  }
  return [...duplicates];
}

export function normalizeRoutePath(value: string): string {
  const trimmed = value.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    const url = new URL(trimmed);
    return normalizeRoutePath(`${url.pathname}${url.search}`);
  }
  const [withoutHash] = trimmed.split('#', 1);
  const path = withoutHash?.startsWith('/') ? withoutHash : `/${withoutHash ?? ''}`;
  const normalized = path.replace(/\/{2,}/g, '/');
  return normalized.length > 1 ? normalized.replace(/\/$/, '') : normalized;
}
