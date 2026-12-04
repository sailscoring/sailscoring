/**
 * The public site snapshot (#792): everything the `/p` pages show, kept in
 * Blob storage so that serving a page never reads Postgres.
 *
 * Postgres is read only to rebuild the snapshot, which every writer that
 * changes what `/p` shows does after its write commits (see `refresh.ts`).
 * A page then reads one workspace's nav object plus at most one content
 * object — and, for a results page, the stored page itself.
 *
 *   site/v1/workspaces.json                public slug → workspace id
 *   site/v1/directory.json                 the `/p` directory
 *   site/v1/{ws}/nav.json                  what every page of the workspace reads
 *   site/v1/{ws}/group/{slug}.{hash}.json  a slug group's publications
 *   site/v1/{ws}/listing.{hash}.json       the workspace listing
 *   site/v1/{ws}/index-rows.{hash}.json    what `index.json` lists
 *   site/v1/{ws}/ranking/{slug}.{hash}.json  a ranking ladder
 *   site/v1/{ws}/competitors.{hash}.json   the competitor index
 *   site/v1/{ws}/competitor/{ref}.json     a competitor's timeline
 *   site/v1/{ws}/people.json               the timelines' hashes, for rebuilds
 *
 * Content objects carry their hash in their key and never change, so the nav
 * names exactly the versions it was built with, and rewriting the nav is the
 * one step that moves readers to a new snapshot. An object the nav stops
 * naming is deleted a day later, so a reader that fetched the previous nav a
 * moment ago still finds what it names. Timelines are the exception: there
 * can be thousands, too many to name in the nav every page reads, so each
 * sits at a fixed key under its public handle and is overwritten in place.
 *
 * Plain data only — no server imports — so the shapes can be tested and
 * reasoned about on their own.
 */

import type { CareerArc } from '../career-arc';
import type { PublicIndexInputRow } from '../published-index-json';
import type { CompetitorIndexEntry } from '../published-competitor-index';
import type { Directory } from '../published-directory';
import type { PublishedCategory } from '../published-category';
import type {
  listPublishedByWorkspace,
  PublicWorkspace,
  PublishedGroupMember,
} from '../published-repository';
import type { PublishedSeasonTreeRows } from '../published-season-tree';
import type { RankingConfig } from '../ranking';
import type {
  AsPublishedRankingRecord,
  RankingStandingsData,
} from '../ranking-standings';

/** The format's version: part of every key, so a new format is written
 *  beside the old one rather than over it. */
export const SITE_FORMAT_VERSION = 1;

const ROOT = `site/v${SITE_FORMAT_VERSION}`;

export function workspacesKey(): string {
  return `${ROOT}/workspaces.json`;
}

export function directoryKey(): string {
  return `${ROOT}/directory.json`;
}

export function navKey(workspaceId: string): string {
  return `${ROOT}/${workspaceId}/nav.json`;
}

export function peopleKey(workspaceId: string): string {
  return `${ROOT}/${workspaceId}/people.json`;
}

/** A content object's key: its name below the workspace, and its hash. */
export function contentKey(workspaceId: string, name: string, hash: string): string {
  return `${ROOT}/${workspaceId}/${name}.${hash}.json`;
}

/** A timeline's key, under the handle its public URL names. */
export function competitorKey(workspaceId: string, ref: string): string {
  return `${ROOT}/${workspaceId}/competitor/${ref}.json`;
}

/** The workspaces with anything public, by public slug. A slug missing here
 *  is a 404 for every page below it. */
export interface SiteWorkspaces {
  version: typeof SITE_FORMAT_VERSION;
  /** The source digest it was built from. */
  digest: string;
  bySlug: Record<string, string>;
}

export interface SiteDirectory {
  version: typeof SITE_FORMAT_VERSION;
  directory: Directory;
  /** A hash of `directory`, for the page's ETag. */
  hash: string;
}

/** A content object the nav names: the part of its key after the workspace,
 *  and the hash that completes it. */
export interface ContentRef {
  name: string;
  hash: string;
}

/** A ranking as the nav lists it. Computed ladders come first, then the
 *  as-published record, as the ranking index shows them. */
export interface SiteRankingRef extends ContentRef {
  slug: string;
  title: string;
  kind: 'computed' | 'as-published';
}

export interface SiteNav {
  version: typeof SITE_FORMAT_VERSION;
  /** The source digests each part was built from (see `digest.ts`). */
  digests: { site: string; people: string };
  workspace: PublicWorkspace;
  folderMeta: [string, { label: string | null; season: string | null }][];
  /** The season tree's rows, with each publish time in ms. */
  seasonRows: {
    publications: (Omit<PublishedSeasonTreeRows['publications'][number], 'publishedAt'> & {
      publishedAt: number;
    })[];
    defined: PublishedSeasonTreeRows['defined'];
  };
  categories: PublishedCategory[];
  redirects: Record<string, string>;
  /** Slug → its group object. */
  groups: Record<string, ContentRef>;
  /** Null while the workspace has published nothing. */
  listing: ContentRef | null;
  indexRows: ContentRef | null;
  /** Whether the workspace listing links the competitor index. */
  competitorsLink: boolean;
  /** Null when there is no competitor index to serve. */
  competitorIndex: ContentRef | null;
  rankings: SiteRankingRef[];
  /** Content keys the nav stopped naming, with when; deleted a day later. */
  retired: Record<string, number>;
}

/** A slug group's members, as `getPublishedGroupByWorkspaceSlug` gives them. */
export type SiteGroup = PublishedGroupMember[];

/** The workspace listing as `listPublishedByWorkspace` gives it. */
export type ListingItem = Awaited<ReturnType<typeof listPublishedByWorkspace>>[number];

/** The workspace listing, with the orders JSON can't carry (Infinity, for
 *  "unordered") as null. */
export type SiteListing = (Omit<ListingItem, 'categoryOrder' | 'seriesOrder' | 'contributors'> & {
  categoryOrder: number | null;
  seriesOrder: number | null;
  contributors: (Omit<ListingItem['contributors'][number], 'categoryOrder'> & {
    categoryOrder: number | null;
  })[];
})[];

export type SiteIndexRows = PublicIndexInputRow[];

export type SiteRanking =
  | {
      kind: 'computed';
      name: string;
      /** The config narrowed to the published series. */
      config: RankingConfig;
      standings: RankingStandingsData;
    }
  | {
      kind: 'as-published';
      record: AsPublishedRankingRecord;
      /** The identity slugs in its table that exist in the workspace. */
      linkable: string[];
    };

export type SiteCompetitorIndex = CompetitorIndexEntry[];

/** What sits at a timeline's key: the timeline, or — under an identity's id,
 *  when it also has a slug — where to find it. */
export type SiteCompetitor =
  | { kind: 'timeline'; arc: CareerArc }
  | { kind: 'alias'; slug: string };

/** The timelines a rebuild wrote, so the next writes only what changed and
 *  deletes what is gone. */
export interface SitePeople {
  version: typeof SITE_FORMAT_VERSION;
  /** Identity id → the keys its timeline is under, and its hash. */
  timelines: Record<string, { refs: string[]; hash: string }>;
}

/** Infinity → null, for a listing order on its way into JSON. */
export function orderToJson(order: number): number | null {
  return Number.isFinite(order) ? order : null;
}

/** The reverse of {@link orderToJson}. */
export function orderFromJson(order: number | null): number {
  return order ?? Number.POSITIVE_INFINITY;
}

export function listingToJson(items: ListingItem[]): SiteListing {
  return items.map((it) => ({
    ...it,
    categoryOrder: orderToJson(it.categoryOrder),
    seriesOrder: orderToJson(it.seriesOrder),
    contributors: it.contributors.map((c) => ({
      ...c,
      categoryOrder: orderToJson(c.categoryOrder),
    })),
  }));
}

export function listingFromJson(items: SiteListing): ListingItem[] {
  return items.map((it) => ({
    ...it,
    categoryOrder: orderFromJson(it.categoryOrder),
    seriesOrder: orderFromJson(it.seriesOrder),
    contributors: it.contributors.map((c) => ({
      ...c,
      categoryOrder: orderFromJson(c.categoryOrder),
    })),
  }));
}

export function seasonRowsToJson(rows: PublishedSeasonTreeRows): SiteNav['seasonRows'] {
  return {
    publications: rows.publications.map((p) => ({ ...p, publishedAt: p.publishedAt.getTime() })),
    defined: rows.defined,
  };
}

export function seasonRowsFromJson(rows: SiteNav['seasonRows']): PublishedSeasonTreeRows {
  return {
    publications: rows.publications.map((p) => ({ ...p, publishedAt: new Date(p.publishedAt) })),
    defined: rows.defined,
  };
}
