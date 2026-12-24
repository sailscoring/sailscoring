/**
 * Canonical logo library helpers (shared logo library tier 3). The catalogue is
 * generated at build time into `generated/manifest.ts`; the asset bytes are
 * served from the synced `/canonical-logos/{file}` path. A picker writes a
 * canonical URL into a series' venue/event slot exactly like a flag-locker
 * indirection URL — the renderer just emits `<img src>`.
 */

import type { CanonicalLogo, CanonicalLogoClass } from './types';
import { CANONICAL_LOGOS, CANONICAL_DATASET_VERSION } from './generated/manifest';

export type { CanonicalLogo, CanonicalLogoClass };
export { CANONICAL_LOGOS, CANONICAL_DATASET_VERSION };

export const CANONICAL_CLASS_LABELS: Record<CanonicalLogoClass, string> = {
  'governing-body': 'Governing body',
  'sailing-club': 'Sailing club',
  'class-assoc': 'Class association',
  sponsor: 'Sponsor',
  venue: 'Venue',
  regatta: 'Regatta',
};

/** The dedicated canonical-logo origin, when configured. In production this is
 *  `https://logos.sailscoring.ie`, which serves the dataset bundle at its root
 *  (`/{file}`). When unset — local dev, CI, e2e — the app self-hosts the synced
 *  bundle under `/canonical-logos/{file}` from `public/` instead. */
const CANONICAL_ORIGIN = (process.env.NEXT_PUBLIC_CANONICAL_LOGOS_URL ?? '').replace(
  /\/$/,
  '',
);

/**
 * Public URL for a canonical asset. With a dedicated origin configured it is
 * `{origin}/{file}` (already absolute); otherwise the app-hosted fallback
 * `{appBase}/canonical-logos/{file}` — `appBase` is `NEXT_PUBLIC_APP_URL` so
 * downloaded/published exports resolve absolutely, empty for same-origin
 * in-app rendering. The hosting choice is isolated to this one helper.
 */
export function canonicalLogoUrl(file: string, appBase = ''): string {
  if (CANONICAL_ORIGIN) return `${CANONICAL_ORIGIN}/${file}`;
  return `${appBase.replace(/\/$/, '')}/canonical-logos/${file}`;
}

/** Where production serves the bundle. Recognised whatever this process is
 *  configured with, so an operator script can read what the app wrote. */
const PUBLIC_ORIGIN = 'https://logos.sailscoring.ie';

const CANONICAL_PATH_RE = /\/canonical-logos\/([A-Za-z0-9._-]+)$/;

/** The asset filename if `url` is a canonical reference (dedicated origin or
 *  app-hosted fallback, absolute or relative), else null — lets the picker
 *  recognise and pre-select a stored canonical choice and distinguish it from a
 *  hand-typed URL or a flag-locker reference. */
export function parseCanonicalLogoFile(url: string): string | null {
  const u = url.trim();
  for (const origin of [CANONICAL_ORIGIN, PUBLIC_ORIGIN]) {
    if (!origin || !u.startsWith(`${origin}/`)) continue;
    const rest = u.slice(origin.length + 1);
    return rest && !rest.includes('/') ? rest : null;
  }
  const m = u.match(CANONICAL_PATH_RE);
  return m ? m[1] : null;
}

/** Catalogue entry whose primary `file` matches a parsed filename. */
export function findCanonicalByFile(file: string): CanonicalLogo | undefined {
  return CANONICAL_LOGOS.find((l) => l.file === file);
}

/** The canonical logo `url` refers to, if it is one. */
export function canonicalLogoForUrl(url: string): CanonicalLogo | undefined {
  const file = parseCanonicalLogoFile(url);
  return file ? findCanonicalByFile(file) : undefined;
}

/** Names compare without accents, case or punctuation: "Royal St. George
 *  Yacht Club" is "Royal St George Yacht Club". */
function nameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f.'’]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** The clubs and venues whose position the catalogue records. */
export function clubsWithPosition(): (CanonicalLogo & { position: { lat: number; lng: number } })[] {
  return CANONICAL_LOGOS.flatMap((l) => (l.position ? [{ ...l, position: l.position }] : []));
}

/** The club or venue called `name`, when the catalogue has its position. */
export function clubWithPositionNamed(name: string) {
  const key = nameKey(name);
  return key ? clubsWithPosition().find((l) => nameKey(l.displayName) === key) : undefined;
}

/** The official homepage of the canonical logo referenced by `url`, if `url` is
 *  a canonical reference and the catalogue records one — else undefined. Lets a
 *  logo slot default its companion website field to the org's site. */
export function canonicalHomepageForUrl(url: string): string | undefined {
  return canonicalLogoForUrl(url)?.homepageUrl;
}
