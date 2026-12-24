/**
 * Activity action vocabulary and the pure `activityKind` mapping (#153).
 *
 * Client-safe (no `server-only`): the write seam and read queries live in
 * `lib/activity-log.ts`, but the action strings and the icon-grouping helper
 * are needed by the client Activity surfaces too, so they live here.
 */

/**
 * The action vocabulary. Coarse and stable; surfaces key icons/grouping off
 * `activityKind(action)`, and an unknown string degrades gracefully rather
 * than throwing, so a newer server writing an action an older client doesn't
 * recognise never crashes the feed.
 */
export const ACTIVITY_ACTIONS = [
  'series.created',
  'series.updated',
  // A settings save that moved something the results depend on — the discard
  // profile, DNF scoring, which races count for which fleets. Split out from
  // the general edit because "did someone change how this is scored?" is the
  // question a reader of the feed most needs answered.
  'series.scoring-updated',
  'series.renamed',
  'series.archived',
  'series.unarchived',
  'series.finalised',
  'series.reopened',
  'series.recategorized',
  'series.deleted',
  'series.restored',
  'series.purged',
  'series.copied',
  'series.imported',
  'series.created-follow-on',
  'series.reverted',
  'series.archive-ingested',
  'series.archive-removed',
  'identities.archive-applied',
  'rankings.archive-ingested',
  'rankings.archive-removed',
  'competitors.imported',
  'competitors.rrs_pushed',
  'competitors.handicaps_updated',
  // A scorer forced one of the external rating feeds to refetch (#594). A
  // workspace action, not a series one: the listing is shared, and the
  // handicap update that follows is logged against its own series.
  'handicaps.source-refreshed',
  'competitors.cleared',
  'competitors.deleted',
  'competitors.updated',
  'competitor.updated',
  'competitor.deleted',
  'fleet.updated',
  'fleet.deleted',
  'fleets.cleared',
  'race.added',
  'race.updated',
  'race.deleted',
  'races.generated',
  'races.cleared',
  'races.reordered',
  'sub-series.created',
  'sub-series.renamed',
  'sub-series.updated',
  'sub-series.deleted',
  'sub-series.cleared',
  'finishes.recorded',
  'finishes.entered',
  'finishes.cleared',
  'finish.deleted',
  // Finish sheet submissions: a recording handed to the scorer, and the
  // scorer's decision on it. Revisions of one submission fold together.
  'finishes.submitted',
  'finishes.submission-withdrawn',
  'finishes.submission-applied',
  'finishes.submission-dismissed',
  'starts.updated',
  'starts.cleared',
  'ratings.updated',
  'ratings.cleared',
  'split-fleets.configured',
  'split-fleets.removed',
  'split-fleets.round-committed',
  'split-fleets.round-deleted',
  'publish.published',
  'publish.unpublished',
  'publish.page-retracted',
  'publish.page-moved',
  'publish.ftp-uploaded',
  // The workspace's entry in the public directory at `/p/` changed: listed or
  // not, or its description.
  'publish.directory-updated',
  // The workspace's venue position, which places it on that directory's map.
  'publish.position-updated',
  'support.joined',
  'support.left',
  'member.invited',
  'member.joined',
  'member.role-changed',
  'member.removed',
  'member.left',
  'invitation.cancelled',
] as const;

export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export type ActivityKind =
  | 'series'
  | 'competitor'
  | 'fleet'
  | 'race'
  | 'finish'
  | 'publish'
  | 'member'
  | 'other';

/**
 * Maps an action to its display kind (drives the icon/colour on the Activity
 * surfaces). Pure and total: any unrecognised action — including a future one
 * this build predates — falls back to `'other'`.
 */
export function activityKind(action: string): ActivityKind {
  if (action.startsWith('series.')) return 'series';
  // The archive identity apply (ADR-010) groups with the competitor work, and
  // so does a rating-source refresh: a handicap is a competitor's, and the
  // refresh reads in the feed the update that follows it applies.
  if (
    action.startsWith('competitor') ||
    action.startsWith('identities.') ||
    action.startsWith('handicaps.')
  ) {
    return 'competitor';
  }
  if (action.startsWith('fleet') || action.startsWith('split-fleets.')) return 'fleet';
  if (action.startsWith('finish')) return 'finish';
  // Marks and courses are the course library earlier versions kept, which
  // older rows still name: race data, what the starts were scored over.
  if (action.startsWith('race') || action.startsWith('sub-series.') || action.startsWith('starts.') || action.startsWith('ratings.') || action.startsWith('mark') || action.startsWith('course')) return 'race';
  // As-published ranking ingests (#309) are workspace-level series-regime
  // work; they group with the series activity.
  if (action.startsWith('rankings.')) return 'series';
  // Results going out — to a Sail Scoring page or a club's own web server.
  // Its own kind: publishing is the act a reader of the feed most often wants
  // to find, and it is neither an edit to the series nor a change to who can
  // see it.
  if (action.startsWith('publish.')) return 'publish';
  // Who is in the workspace: invitations, joins, role changes, removals,
  // and a support session joining and leaving.
  if (
    action.startsWith('support.') ||
    action.startsWith('member.') ||
    action.startsWith('invitation.')
  ) {
    return 'member';
  }
  return 'other';
}
