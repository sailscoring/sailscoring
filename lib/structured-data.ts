/**
 * schema.org JSON-LD for the public results pages: what an event is, who ran
 * it, where and when, for search engines and other machine readers.
 *
 * It deliberately says nothing about competitors or their results. No
 * `Person` is ever described, and a personal workspace, whose name may be a
 * person's, is never described as an organisation.
 *
 * The renderers know neither where a page will be served nor, on a results
 * page, which club published it, so the `/p` route fills those in with
 * {@link completeJsonLd}. Downloaded and FTP copies go without.
 */

import { isPersonalWorkspaceSlug } from './features';

/** Part of every served page's ETag: bump it when the structured data changes
 *  shape, so a browser holding an earlier copy is sent the new one. */
export const STRUCTURED_DATA_REVISION = 1;

export interface JsonLdNode {
  [key: string]: unknown;
}

function geoLd(position: { lat: number; lng: number }): JsonLdNode {
  return {
    '@type': 'GeoCoordinates',
    latitude: position.lat,
    longitude: position.lng,
  };
}

/** The opening tag of our own block, which is how the serve-time step finds it
 *  in a stored page. Page content is escaped, so it cannot forge one. */
const OPEN = '<script type="application/ld+json" data-sailscoring>';
const CLOSE = '</script>';

/** A `<script>` block holding `node`. `<` is written as a JSON escape so no
 *  value can close the script element. */
export function jsonLdScript(node: JsonLdNode): string {
  const json = JSON.stringify(node).replace(/</g, '\\u003c');
  return `${OPEN}${json}${CLOSE}`;
}

export interface SportsEventInput {
  seriesName: string;
  /** Set on a page about one fleet, which makes it a part of the series. */
  fleetName?: string;
  venue?: string;
  venueUrl?: string;
  venuePosition?: { lat: number; lng: number };
  startDate?: string;
  endDate?: string;
}

/** The first and last of a set of race dates, undated races aside. */
export function raceDateRange(dates: readonly string[]): { startDate: string; endDate: string } {
  const dated = dates.filter(Boolean).sort();
  return { startDate: dated[0] ?? '', endDate: dated.at(-1) ?? '' };
}

export function sportsEventLd(input: SportsEventInput): JsonLdNode {
  const { seriesName, fleetName, venue, venueUrl, venuePosition } = input;
  const event = (name: string): JsonLdNode => ({
    '@type': 'SportsEvent',
    name,
    sport: 'Sailing',
  });
  const location =
    venue || venuePosition
      ? {
          '@type': 'Place',
          ...(venue ? { name: venue } : {}),
          ...(venue && venueUrl ? { url: venueUrl } : {}),
          ...(venuePosition ? { geo: geoLd(venuePosition) } : {}),
        }
      : null;
  // A series stores no end date when it runs on one day; an event's end is
  // still that day, and search engines expect to be told it.
  const endDate = input.endDate || input.startDate;
  return {
    '@context': 'https://schema.org',
    ...event(fleetName ? `${seriesName} — ${fleetName}` : seriesName),
    ...(input.startDate ? { startDate: input.startDate } : {}),
    ...(endDate ? { endDate } : {}),
    ...(location ? { location } : {}),
    ...(fleetName ? { superEvent: event(seriesName) } : {}),
  };
}

/** A listing page's events, in the order shown. Hrefs are the page's own
 *  root-relative ones; {@link completeJsonLd} makes them absolute. Empty
 *  string when there is nothing to list. */
export function itemListScript(items: readonly { name: string; href: string }[]): string {
  if (items.length === 0) return '';
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      url: item.href,
    })),
  });
}

/** The workspace page's club, and where it is when it has said. Empty string
 *  for a personal workspace. */
export function organizationScript(
  workspaceSlug: string,
  name: string,
  position?: { lat: number; lng: number },
): string {
  if (isPersonalWorkspaceSlug(workspaceSlug)) return '';
  return jsonLdScript({
    '@context': 'https://schema.org',
    '@type': 'SportsOrganization',
    name,
    url: `/p/${workspaceSlug}`,
    ...(position ? { location: { '@type': 'Place', name, geo: geoLd(position) } } : {}),
  });
}

/**
 * Fill in what only the server of a page knows: absolute URLs, a results
 * page's own `url`, and the club that organised it. A page without our block
 * (published before there was one) comes back unchanged.
 */
export function completeJsonLd(
  html: string,
  served: {
    origin: string;
    pathname: string;
    workspace?: { slug: string; name: string };
  },
): string {
  const start = html.indexOf(OPEN);
  if (start === -1) return html;
  const from = start + OPEN.length;
  const to = html.indexOf(CLOSE, from);
  if (to === -1) return html;

  let node: JsonLdNode;
  try {
    node = JSON.parse(html.slice(from, to)) as JsonLdNode;
  } catch {
    return html;
  }
  const absolute = (url: unknown) =>
    typeof url === 'string' && url.startsWith('/') ? served.origin + url : url;

  if (node['@type'] === 'SportsEvent') {
    node.url = served.origin + served.pathname;
    const { workspace } = served;
    if (workspace && !isPersonalWorkspaceSlug(workspace.slug)) {
      node.organizer = {
        '@type': 'SportsOrganization',
        name: workspace.name,
        url: `${served.origin}/p/${workspace.slug}`,
      };
    }
  } else if (node['@type'] === 'SportsOrganization') {
    node.url = absolute(node.url);
  } else if (Array.isArray(node.itemListElement)) {
    node.itemListElement = (node.itemListElement as JsonLdNode[]).map((item) => ({
      ...item,
      url: absolute(item.url),
    }));
  }
  return html.slice(0, start) + jsonLdScript(node) + html.slice(to + CLOSE.length);
}
