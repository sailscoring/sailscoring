'use client';

import { PositionCard } from '@/components/position/position-card';
import { useSetWorkspacePosition, useWorkspacePosition } from '@/hooks/use-workspace-position';

/** Where the workspace's club sails from. */
export function WorkspacePositionCard({ isPersonal }: { isPersonal: boolean }) {
  const { data: position } = useWorkspacePosition();
  const setPosition = useSetWorkspacePosition();
  if (position === undefined) return null;
  return (
    <PositionCard
      testId="workspace-position"
      value={position}
      onSave={(next) => setPosition.mutateAsync(next)}
    >
      Where your club sails from. A new series starts with this as its venue
      position; changing it here doesn’t change the series you already have.
      {!isPersonal && ' The public directory shows your club here on its map.'}
      {' '}Leave it empty if your events move from place to place.
    </PositionCard>
  );
}
