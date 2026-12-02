/**
 * Custom hook for managing share grants
 *
 * Provides a unified interface for CRUD operations on share grants
 * while handling query invalidation after mutations.
 */
import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import {
  useListShareGrants,
  useCreateShareGrant,
  useChangeShareGrantRole,
  useDeleteShareGrant,
  listShareGrantsQuery,
} from "@/lib/generated/v1betaApi/v1betaApiComponents";

import type {
  ShareGrant,
  CreateShareGrantRequest,
} from "@/lib/generated/v1betaApi/v1betaApiSchemas";

interface UseShareGrantsOptions {
  resourceType: string;
  resourceId: string;
}

interface UseShareGrantsResult {
  grants: ShareGrant[] | undefined;
  isLoading: boolean;
  error: unknown;
  createGrant: (
    input: Omit<CreateShareGrantRequest, "resource_type" | "resource_id">,
  ) => Promise<void>;
  changeRole: (grantId: string, role: string) => Promise<void>;
  deleteGrant: (grantId: string) => Promise<void>;
  refetch: () => Promise<void>;
}

/**
 * Hook for managing share grants for a specific resource
 */
export function useShareGrants({
  resourceType,
  resourceId,
}: UseShareGrantsOptions): UseShareGrantsResult {
  const queryClient = useQueryClient();

  // Fetch share grants for the resource
  const {
    data,
    isLoading,
    error,
    refetch: refetchQuery,
  } = useListShareGrants({
    queryParams: {
      resource_type: resourceType,
      resource_id: resourceId,
    },
  });

  const refreshAccess = useCallback(async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: listShareGrantsQuery({
          queryParams: { resource_type: resourceType, resource_id: resourceId },
        }).queryKey,
      }),
      queryClient.invalidateQueries({
        queryKey: ["api", "v1beta", "assistants"],
      }),
    ]);
  }, [queryClient, resourceType, resourceId]);
  const createMutation = useCreateShareGrant({ onSuccess: refreshAccess });
  const roleMutation = useChangeShareGrantRole({ onSuccess: refreshAccess });
  const deleteMutation = useDeleteShareGrant({ onSuccess: refreshAccess });

  const createGrant = async (
    input: Omit<CreateShareGrantRequest, "resource_type" | "resource_id">,
  ) => {
    await createMutation.mutateAsync({
      body: { ...input, resource_type: resourceType, resource_id: resourceId },
    });
  };
  const deleteGrant = async (grantId: string) => {
    await deleteMutation.mutateAsync({ pathParams: { grantId } });
  };
  const changeRole = async (grantId: string, role: string) => {
    await roleMutation.mutateAsync({ pathParams: { grantId }, body: { role } });
  };

  // Refetch share grants
  const refetch = useCallback(async () => {
    await refetchQuery();
  }, [refetchQuery]);

  return {
    grants: data?.grants,
    isLoading,
    error,
    createGrant,
    deleteGrant,
    changeRole,
    refetch,
  };
}
