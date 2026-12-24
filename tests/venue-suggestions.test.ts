import { describe, expect, test, vi } from 'vitest';

vi.mock('@/lib/canonical-logos/generated/manifest', () => ({
  CANONICAL_DATASET_VERSION: 'v0.0.0',
  CANONICAL_LOGOS: [
    {
      id: 'kinsale-yc', logoClass: 'sailing-club', displayName: 'Kinsale Yacht Club',
      file: 'kinsale-yc.svg', format: 'svg', quality: 'ok', position: { lat: 51.703, lng: -8.522 },
    },
  ],
}));

import { suggestPositions } from '@/lib/venue-suggestions';

const HOWTH = { lat: 53.392, lng: -6.066 };
const GALWAY = { lat: 53.243, lng: -8.976 };
const KINSALE = { lat: 51.703, lng: -8.522 };

const series = (id: string, venue: string, startDate: string, venuePosition?: typeof HOWTH) => ({
  id, venue, startDate, createdAt: Date.UTC(2020, 0, 1), venuePosition,
});

const labels = (list: { label: string }[]) => list.map((s) => s.label);

describe('suggestPositions', () => {
  test('offers the places other series used, newest first, each once', () => {
    const got = suggestPositions(
      series('me', '', '2026-06-01'),
      [
        series('a', 'Howth', '2023-05-01', { lat: 53.3, lng: -6 }),
        series('b', 'Galway', '2024-05-01', GALWAY),
        series('c', 'Howth', '2025-05-01', HOWTH),
        series('d', 'Nowhere yet', '2025-06-01'),
      ],
      null,
    );
    expect(got).toEqual([
      { label: 'Howth', position: HOWTH },
      { label: 'Galway', position: GALWAY },
    ]);
  });

  test('puts the club the venue names first, then the workspace’s own', () => {
    const got = suggestPositions(
      series('me', 'Kinsale Yacht Club', '2026-06-01'),
      [series('b', 'Galway', '2024-05-01', GALWAY), series('k', 'Kinsale', '2024-05-01', KINSALE)],
      HOWTH,
    );
    expect(labels(got)).toEqual(['Kinsale Yacht Club', 'This workspace’s position', 'Galway']);
  });

  test('never offers the position the series already has', () => {
    const got = suggestPositions(
      series('me', '', '2026-06-01', HOWTH),
      [series('c', 'Howth', '2025-05-01', { lat: 53.3921, lng: -6.0662 })],
      HOWTH,
    );
    expect(got).toEqual([]);
  });
});
