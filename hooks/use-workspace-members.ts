'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { authClient } from '@/lib/auth-client';
import type { WorkspaceRole } from '@/lib/auth/permissions';

import { queryKeys } from './query-keys';

/**
 * Member + invitation management for the active workspace (#153). These wrap
 * the Better Auth organization client directly — no /api/v1 surface — and all
 * operate on the active organization. Mutations invalidate the members query
 * so the card reflects changes immediately.
 */

export type { WorkspaceRole };

export interface WorkspaceMemberRow {
  id: string;
  userId: string;
  role: string;
  user: { email: string; name: string | null };
}

export interface WorkspaceInvitationRow {
  id: string;
  email: string;
  role: string | null;
  status: string;
  /** A Date in-process, an ISO string once it has crossed the wire. */
  expiresAt: Date | string;
}

export interface FullWorkspace {
  /** The active organization's id — what `leave` has to name. */
  id: string;
  members: WorkspaceMemberRow[];
  invitations: WorkspaceInvitationRow[];
}

function unwrap<T>(res: { data: T | null; error: { message?: string } | null }): T {
  if (res.error) throw new Error(res.error.message ?? 'request failed');
  return res.data as T;
}

export function useFullWorkspace() {
  return useQuery<FullWorkspace>({
    queryKey: queryKeys.workspaceMembers.all,
    queryFn: async () => {
      const full = unwrap(await authClient.organization.getFullOrganization());
      const f = full as unknown as {
        id: string;
        members?: WorkspaceMemberRow[];
        invitations?: WorkspaceInvitationRow[];
      };
      return {
        id: f.id,
        members: f.members ?? [],
        // Only pending invitations are actionable; accepted/cancelled ones
        // are noise on the card. Pending includes expired — the card marks
        // those so they can be resent.
        invitations: (f.invitations ?? []).filter((i) => i.status === 'pending'),
      };
    },
  });
}

export function useInviteMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ email, role }: { email: string; role: WorkspaceRole }) =>
      authClient.organization.inviteMember({ email, role }).then(unwrap),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: queryKeys.workspaceMembers.all }),
    // Already a member, already invited: the card renders the plugin's
    // refusal beside the form, as it does for leaving.
    meta: { errorShownToUser: true },
  });
}

export function useUpdateMemberRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ memberId, role }: { memberId: string; role: WorkspaceRole }) =>
      authClient.organization.updateMemberRole({ memberId, role }).then(unwrap),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: queryKeys.workspaceMembers.all }),
    meta: { errorShownToUser: true },
  });
}

export function useRemoveMember() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (memberIdOrEmail: string) =>
      authClient.organization.removeMember({ memberIdOrEmail }).then(unwrap),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: queryKeys.workspaceMembers.all }),
    meta: { errorShownToUser: true },
  });
}

/**
 * Leave the active workspace yourself. The plugin refuses when you are its
 * only owner — that message is the guard, surfaced as-is — and otherwise
 * removes your member row and clears the session's active workspace, so the
 * caller must hard-reload: the resolver then lands on the personal workspace.
 */
export function useLeaveWorkspace() {
  return useMutation({
    mutationFn: (organizationId: string) =>
      authClient.organization.leave({ organizationId }).then(unwrap),
    // The card renders the refusal; it is an answer, not a lost write.
    meta: { errorShownToUser: true },
  });
}

export function useCancelInvitation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (invitationId: string) =>
      authClient.organization.cancelInvitation({ invitationId }).then(unwrap),
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: queryKeys.workspaceMembers.all }),
    meta: { errorShownToUser: true },
  });
}
