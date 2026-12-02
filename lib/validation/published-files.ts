import { z } from 'zod';

/**
 * The files of a workspace's publications, as stored: what a mirror of them
 * reads (`GET /api/v1/published/files`). Each page and data file is fetched
 * from its `url`, which returns the stored file exactly as published — no
 * navigation, no footer. Only what is already public is listed.
 *
 * No server imports: the CLI parses the listing with this schema too.
 */

/** One file of a publication. `path` is where the public site serves it,
 *  `url` where a keyed client fetches the stored copy; both are relative to
 *  the app's origin. */
const fileSchema = z.object({
  subPath: z.string(),
  path: z.string(),
  url: z.string(),
});

export const publishedFilePageSchema = fileSchema.extend({
  /** The page's label as the published navigation shows it. */
  label: z.string(),
  kind: z.enum(['standings', 'race-results', 'prizes', 'entry-list', 'schedule', 'other']),
});

export const publishedFilesItemSchema = z.object({
  /** The publication's id. */
  id: z.string(),
  /** Null for an orphan: its series was deleted, its pages are still up. */
  seriesId: z.string().nullable(),
  /** The series' name; for an orphan, the name of its folder. */
  name: z.string(),
  slug: z.string(),
  /** Results ingested as originally published (ADR-010), whose source is
   *  already held elsewhere. Not "archived": an archived series that is still
   *  published is an ordinary publication. */
  asPublished: z.boolean(),
  orphaned: z.boolean(),
  /** ISO time of the last publish. */
  publishedAt: z.string(),
  /** Changes whenever any of the publication's files does. */
  contentHash: z.string(),
  pages: z.array(publishedFilePageSchema),
  /** The `.sailscoring.json` data file; null when the series opted out of
   *  the data file or publishes none. */
  dataFile: fileSchema.nullable(),
});

export const publishedFilesListSchema = z.array(publishedFilesItemSchema);

export type PublishedFilePage = z.infer<typeof publishedFilePageSchema>;
export type PublishedFilesItem = z.infer<typeof publishedFilesItemSchema>;
