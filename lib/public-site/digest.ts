import 'server-only';

import { sql, type SQL } from 'drizzle-orm';

import { getDb } from '../db/client';

/**
 * Source digests for the public site snapshot (#792): an md5, computed in
 * Postgres, over every row a part of the snapshot is built from. A rebuild
 * compares it with the digest the snapshot records and skips the part when
 * they match, so a write that changes nothing public — a race-day save in a
 * workspace with thousands of competitor timelines — costs these few queries
 * and no rebuild. Only the 32-character digest crosses the wire.
 *
 * A digest that misses an input leaves that part stale, which is why the
 * daily rebuild ignores the digests and recomputes everything. Keep each list
 * in step with what its builder in `build.ts` reads.
 */

/** md5 over a query's rows, order-independent. */
function rowsDigest(rows: SQL): SQL {
  return sql`(select md5(coalesce(string_agg(r::text, '|' order by r::text), '')) from (${rows}) r)`;
}

async function digestOf(parts: SQL[]): Promise<string> {
  const joined = sql.join(parts.map(rowsDigest), sql`, `);
  const rows = await getDb().execute<{ d: string }>(sql`select md5(concat_ws('#', ${joined})) as d`);
  return rows[0]!.d;
}

/** The workspace part: what the results pages, the listings, the season
 *  tree, `index.json` and the redirects show. */
export function siteDigest(workspaceId: string): Promise<string> {
  return digestOf([
    sql`select name, slug, logo, metadata from organization where id = ${workspaceId}`,
    sql`select ps.id, ps.slug, ps.series_id, ps.content_hash, ps.published_at,
          ps.published_version, md5(ps.pages::text), md5(coalesce(ps.summary::text, '')),
          ps.data_sub_path, ps.data_blob_url, ps.api_view,
          s.name, s.start_date, s.archived, s.display_order, s.category_id
        from published_series ps left join series s on s.id = ps.series_id
        where ps.workspace_id = ${workspaceId}`,
    sql`select id, name, slug, former_slugs, display_order from categories
        where workspace_id = ${workspaceId}`,
    sql`select path, label, season from published_folders where workspace_id = ${workspaceId}`,
    sql`select label, is_current from workspace_seasons where workspace_id = ${workspaceId}`,
    sql`select from_path, to_path from published_redirects where workspace_id = ${workspaceId}`,
  ]);
}

/** The people part: the rankings, the competitor index and the timelines.
 *
 *  A competitor's live fields count only in an as-published series: in any
 *  other, the timeline shows what was published (the placings), so a
 *  race-day edit to an entry changes nothing here. */
export function peopleDigest(workspaceId: string): Promise<string> {
  return digestOf([
    sql`select metadata from organization where id = ${workspaceId}`,
    sql`select id, slug, label, sail_number, boat_name, club, nationality, managed_by, reviewed_at
        from competitor_identities where workspace_id = ${workspaceId}`,
    sql`select competitor_id, identity_id, role from competitor_identity_links
        where workspace_id = ${workspaceId}`,
    sql`select c.id, c.series_id, c.sail_number, c.clubs, c.names, c.age
        from competitors c join series s on s.id = c.series_id
        where c.workspace_id = ${workspaceId} and s.as_published`,
    sql`select id, name, venue, start_date, as_published, as_published_hash from series
        where workspace_id = ${workspaceId}`,
    sql`select id, series_id, slug, published_at, content_hash, md5(pages::text)
        from published_series where workspace_id = ${workspaceId}`,
    sql`select publication_id, count(*) from published_placings
        where workspace_id = ${workspaceId} group by publication_id`,
    sql`select id, name, slug, config, published_at, display_order, created_at from rankings
        where workspace_id = ${workspaceId}`,
    sql`select id, slug, hash, name, season, fleet_label, ranked_count from as_published_rankings
        where workspace_id = ${workspaceId}`,
  ]);
}

/** The instance part: which workspaces have anything public, and the
 *  directory of them. */
export function instanceDigest(): Promise<string> {
  return digestOf([
    sql`select id, slug, name, logo, metadata from organization o
        where exists (select 1 from published_series p where p.workspace_id = o.id)
           or exists (select 1 from rankings k where k.workspace_id = o.id and k.published_at is not null)
           or exists (select 1 from as_published_rankings a where a.workspace_id = o.id)`,
    sql`select ps.id, ps.workspace_id, ps.slug, ps.series_id, ps.published_at, ps.content_hash,
          md5(coalesce(ps.summary::text, '')), s.name, s.start_date
        from published_series ps left join series s on s.id = ps.series_id`,
    sql`select workspace_id, path, label, season from published_folders`,
    sql`select workspace_id, label, is_current from workspace_seasons`,
  ]);
}
