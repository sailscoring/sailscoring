import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { getWorkspacePosition, setWorkspacePosition } from '@/lib/api-repository';
import type { WorkspacePosition } from '@/lib/features';
import { queryKeys } from './query-keys';

/** Where the active workspace's club sails from; null when it hasn't said. */
export function useWorkspacePosition() {
  return useQuery<WorkspacePosition | null>({
    queryKey: queryKeys.workspacePosition(),
    queryFn: () => getWorkspacePosition(),
  });
}

export function useSetWorkspacePosition() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (position: WorkspacePosition | null) => setWorkspacePosition(position),
    onSuccess: (position) => qc.setQueryData(queryKeys.workspacePosition(), position),
  });
}
