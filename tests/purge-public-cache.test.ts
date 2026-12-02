import { describe, expect, it } from 'vitest';

import { DIRECTORY_CACHE_TAG, publishedCacheTag } from '@/lib/published-cache';
import { MAX_TAGS_PER_REQUEST, parsePurgeArgs, purgeCommands } from '@/scripts/purge-public-cache';
import { publicCacheReminder } from '@/scripts/public-cache-reminder';

describe('parsePurgeArgs', () => {
  it('purges each workspace and the directory its publications feed', () => {
    expect(parsePurgeArgs(['org_a', 'org_b'])).toEqual({
      tags: [publishedCacheTag('org_a'), publishedCacheTag('org_b'), DIRECTORY_CACHE_TAG],
      dryRun: false,
    });
  });

  it('can purge the directory alone', () => {
    expect(parsePurgeArgs(['--directory']).tags).toEqual([DIRECTORY_CACHE_TAG]);
  });

  it('refuses to run with nothing to purge', () => {
    expect(() => parsePurgeArgs([])).toThrow(/at least one workspace id/);
    expect(() => parsePurgeArgs(['--dry-run'])).toThrow(/at least one workspace id/);
  });

  it('refuses an id that would split the comma-separated tag list', () => {
    expect(() => parsePurgeArgs(['org_a,org_b'])).toThrow(/not a workspace id/);
    expect(() => parsePurgeArgs(['--all'])).toThrow(/unknown option/);
  });
});

describe('purgeCommands', () => {
  it('purges in batches the cache API accepts', () => {
    const ids = Array.from({ length: 22 }, (_, i) => `org_${i}`);
    const { tags } = parsePurgeArgs(ids);
    const commands = purgeCommands(tags);
    expect(commands).toHaveLength(2);
    const batches = commands.map((args) => args[args.indexOf('--tag') + 1].split(','));
    expect(batches.map((b) => b.length)).toEqual([MAX_TAGS_PER_REQUEST, 23 - MAX_TAGS_PER_REQUEST]);
    expect(batches.flat()).toEqual(tags);
    expect(commands[0]).toEqual(['cache', 'dangerously-delete', '--tag', batches[0].join(','), '--yes']);
  });

  it('takes one request when the tags fit', () => {
    expect(purgeCommands(parsePurgeArgs(['org_a']).tags)).toHaveLength(1);
  });
});

describe('publicCacheReminder', () => {
  it('names each workspace once, as the purge command takes them', () => {
    expect(publicCacheReminder(['org_a', 'org_b', 'org_a'])).toContain(
      'pnpm public-cache:purge:prod org_a org_b',
    );
  });

  it('says nothing when nothing was written', () => {
    expect(publicCacheReminder([])).toBeNull();
  });
});
