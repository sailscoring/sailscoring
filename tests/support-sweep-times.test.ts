// @vitest-environment node

/**
 * When a support grant is expected to end. Access ends at the first expiry
 * sweep after a grant's time is up, so the times told to the workspace and
 * the operator are the sweep's.
 */
import { describe, expect, test } from 'vitest';

import { formatGrant } from '@/scripts/provision-org';
import {
  DEFAULT_SUPPORT_HOURS,
  expectedSupportEnd,
  formatUtcTime,
  SUPPORT_SWEEP_HOURS_UTC,
  type SupportGrantRow,
} from '@/lib/support-grants';
import vercelConfig from '../vercel.json';

const HOUR_MS = 60 * 60 * 1000;

describe('expectedSupportEnd', () => {
  test.each([
    ['just before a sweep', '2026-12-24T03:59:59.999Z', '2026-12-24T04:00:00.000Z'],
    ['on a sweep', '2026-12-24T04:00:00.000Z', '2026-12-24T04:00:00.000Z'],
    ['just after a sweep', '2026-12-24T04:00:00.001Z', '2026-12-24T16:00:00.000Z'],
    ['after the last sweep of the day', '2026-12-24T16:00:00.001Z', '2026-12-25T04:00:00.000Z'],
    ['over a year end', '2026-12-31T23:30:00.000Z', '2027-01-01T04:00:00.000Z'],
  ])('%s', (_, expiresAt, end) => {
    expect(expectedSupportEnd(new Date(expiresAt)).toISOString()).toBe(end);
  });

  test('a default grant ends within 24 hours, whatever minute it starts', () => {
    const day = Date.UTC(2026, 11, 23);
    // A cron can start at any point in its minute.
    const lateStart = 60_000;
    const longest = Math.max(
      ...Array.from({ length: 24 * 60 }, (_, minute) => {
        // One millisecond in, so a grant can expire just after a sweep.
        const start = day + minute * 60_000 + 1;
        const end = expectedSupportEnd(new Date(start + DEFAULT_SUPPORT_HOURS * HOUR_MS));
        return end.getTime() + lateStart - start;
      }),
    );
    expect(longest).toBeLessThanOrEqual(24 * HOUR_MS);
  });

  test('the sweep hours match the schedule in vercel.json', () => {
    const cron = vercelConfig.crons.find((c) => c.path === '/api/cron/sweep-support-grants');
    expect(cron?.schedule).toBe(`0 ${SUPPORT_SWEEP_HOURS_UTC.join(',')} * * *`);
  });

  test('formats a time in UTC', () => {
    expect(formatUtcTime(new Date('2026-12-24T04:00:00Z'))).toBe('04:00 UTC on 24 December');
  });
});

describe('support list', () => {
  const grant: SupportGrantRow = {
    id: 'sg_1',
    org: { id: 'org_1', name: 'Howth Yacht Club', slug: 'hyc' },
    user: { id: 'usr_1', email: 'support@sailscoring.test', name: 'Support' },
    memberId: 'mem_1',
    role: 'member',
    reason: null,
    grantedAt: new Date('2026-12-23T13:00:00Z'),
    expiresAt: new Date('2026-12-24T00:00:00Z'),
    releasedAt: null,
    releasedBy: null,
  };

  test('before its time is up', () => {
    expect(formatGrant(grant, new Date('2026-12-23T14:00:00Z'))).toContain(
      'time up in 10.0h, expected to end by 04:00 UTC on 24 December',
    );
  });

  test('past its time, waiting for the sweep', () => {
    expect(formatGrant(grant, new Date('2026-12-24T02:00:00Z'))).toContain(
      'time up 2.0h ago, expected to end by 04:00 UTC on 24 December',
    );
  });

  test('still there after the sweep should have ended it', () => {
    expect(formatGrant(grant, new Date('2026-12-24T04:01:00Z'))).toContain(
      'overdue: the sweep due at 04:00 UTC on 24 December has not ended it',
    );
  });
});
