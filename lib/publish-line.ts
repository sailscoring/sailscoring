/**
 * The line beside Publish… that says whether a series' published pages are up
 * to date: what it may say, and when to ask the server. Pure, so that both
 * are tested on their own.
 *
 * A scorer stops reading a line that is sometimes wrong, so it claims only
 * what the last check showed. The time of the last publish is always true, and
 * is all the line says when it doesn't know more.
 */

import type { PageStates, PublicationStatus, UnpublishedChanges } from './types';
import { unpublishedChanges } from './publish-rows';

/** What the line says: there are changes to publish, there are none, or only
 *  when the series was last published. */
export type PublishLineState = 'changes' | 'up-to-date' | 'published';

/** Whether there is something new to publish, and the series version that is
 *  the answer for. */
export interface PublishAnswer {
  version: number;
  result: UnpublishedChanges;
}

/** How long after the last save to ask, so that a run of edits is one check. */
export const AFTER_SAVE_MS = 3_000;
/** The shortest time between two checks. Also how long after the last save to
 *  ask again once there are changes: more edits rarely undo that. */
export const BETWEEN_CHECKS_MS = 30_000;
/** How long the scorer has to have been away for coming back to ask what
 *  other people have done since. */
export const AWAY_MS = 5 * 60_000;

/**
 * The latest answer about the publication as it stands: the page states, or
 * the one that came with the publication's status, whichever was fetched last.
 * A status fetched later than the states with no answer means that something
 * has changed since, so the states no longer count. Neither do states compared
 * with some other publish.
 */
export function latestAnswer(
  status: { data: Pick<PublicationStatus, 'published' | 'checked'>; at: number },
  states: { data: PageStates; at: number } | null,
): PublishAnswer | null {
  const { published, checked } = status.data;
  if (!published) return null;
  if (!states || status.at > states.at) return checked;
  if (states.data.publishedAt !== published.publishedAt) return null;
  return { version: states.data.version, result: unpublishedChanges(states.data.pages) };
}

export interface PublishLineInput {
  /** The latest version of the series known here. */
  version: number;
  answer: PublishAnswer | null;
  /** An edit is being saved, or has been and the series hasn't been read
   *  back, so its version isn't known. */
  saving: boolean;
  /** The last check failed. */
  failed: boolean;
}

export function publishLineState({ version, answer, saving, failed }: PublishLineInput): PublishLineState {
  const current = !saving && answer !== null && answer.version >= version;
  if (current) {
    if (answer.result === 'changes') return 'changes';
    return answer.result === 'none' ? 'up-to-date' : 'published';
  }
  // Another edit on top of unpublished changes leaves them unpublished, short
  // of undoing them, and the next check finds that.
  return answer?.result === 'changes' && !failed ? 'changes' : 'published';
}

/** When to ask, as a time; null for not until something changes. */
export function nextCheckAt(
  input: PublishLineInput & {
    /** When the last edit was seen to be saved. */
    savedAt: number;
    /** When the server was last asked from here. */
    askedAt: number | null;
    /** The version the last check failed for, unless it is to be tried again. */
    gaveUpOn: number | null;
  },
): number | null {
  const { version, answer, saving, failed, savedAt, askedAt, gaveUpOn } = input;
  if (saving) return null;
  if (answer !== null && answer.version >= version) return null;
  if (gaveUpOn !== null && gaveUpOn >= version) return null;
  const quiet = answer?.result === 'changes' && !failed ? BETWEEN_CHECKS_MS : AFTER_SAVE_MS;
  return Math.max(savedAt + quiet, askedAt === null ? 0 : askedAt + BETWEEN_CHECKS_MS);
}
