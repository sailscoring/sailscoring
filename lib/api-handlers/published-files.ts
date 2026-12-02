import 'server-only';

import { NotFoundError } from '@/app/api/v1/_lib/handler';
import type { WorkspaceContext } from '@/lib/auth/require-workspace';
import { readPublishedHtml } from '@/lib/blob-storage';
import { fleetPageLabel, isAuxiliaryPage } from '@/lib/published-index';
import { pageKind } from '@/lib/published-index-json';
import {
  getPublishedById,
  listPublicationsWithSeriesFlag,
  listPublishedForWorkspace,
} from '@/lib/published-repository';
import type { PublishedFilesItem } from '@/lib/validation/published-files';

/**
 * The stored files of a workspace's publications, for a keyed client that
 * mirrors them — an archive repo keeping a copy of what a club published.
 * The public `/p/` pages aren't that copy: they add the navigation, which
 * changes whenever anything else in the workspace is published, and the
 * sponsor footer. The stored files are the published artifact, as the FTP
 * upload and the download are.
 *
 * Only what is already public: a page's stored HTML and the data file a
 * publication serves, never anything read from the live series. Orphans are
 * listed (their pages are still up); an unpublished publication is gone.
 */

/** URL path segments escaped, `/` separators kept. */
function pathOf(...parts: string[]): string {
  return parts
    .flatMap((p) => p.split('/'))
    .map(encodeURIComponent)
    .join('/');
}

export async function listPublishedFiles(
  workspace: WorkspaceContext,
): Promise<PublishedFilesItem[]> {
  const [rows, listed] = await Promise.all([
    listPublicationsWithSeriesFlag(workspace.workspaceId),
    listPublishedForWorkspace(workspace.workspaceId),
  ]);
  const titleOf = new Map(listed.map((l) => [l.id, l.title]));
  const site = `/p/${pathOf(workspace.workspaceSlug)}`;
  return rows.map((row) => {
    const fileUrl = (subPath: string) =>
      `/api/v1/published/${row.id}/files/${pathOf(subPath)}`;
    const single = row.pages.filter((p) => !isAuxiliaryPage(p)).length === 1;
    return {
      id: row.id,
      seriesId: row.seriesId,
      name: titleOf.get(row.id) ?? row.slug,
      slug: row.slug,
      asPublished: row.seriesAsPublished ?? row.summary?.asPublished ?? false,
      orphaned: row.seriesId === null,
      publishedAt: new Date(row.publishedAt).toISOString(),
      contentHash: row.contentHash,
      pages: row.pages.map((page) => ({
        subPath: page.subPath,
        label: fleetPageLabel(page, single),
        kind: pageKind(page),
        path: `${site}/${pathOf(row.slug, page.subPath)}`,
        url: fileUrl(page.subPath),
      })),
      dataFile:
        row.dataSubPath && row.dataBlobUrl
          ? {
              subPath: row.dataSubPath,
              path: `${site}/${pathOf(row.slug, row.dataSubPath)}`,
              url: fileUrl(row.dataSubPath),
            }
          : null,
    };
  });
}

/**
 * One stored file of a publication — a page's HTML or the data file — as it
 * was published. The ETag is the publication's content hash, so a client
 * can tell a file of the publication it listed from one of a publish made
 * since.
 */
export async function readPublishedFile(
  workspace: WorkspaceContext,
  id: string,
  subPath: string,
): Promise<Response> {
  const published = await getPublishedById(id);
  if (!published || published.workspaceId !== workspace.workspaceId) {
    throw new NotFoundError('publication');
  }
  const page = published.pages.find((p) => p.subPath === subPath);
  const isData = !page && !!published.dataBlobUrl && published.dataSubPath === subPath;
  const locator = page?.blobUrl ?? (isData ? published.dataBlobUrl! : null);
  if (!locator) throw new NotFoundError('published-file');
  const body = await readPublishedHtml(locator);
  if (body === null) throw new NotFoundError('published-file');
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': isData ? 'application/json' : 'text/html; charset=utf-8',
      etag: `"${published.contentHash}"`,
      'cache-control': 'no-store',
    },
  });
}
