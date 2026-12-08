import { createContext, useContext, useMemo, type ReactNode } from "react";

import { useFileCapabilities } from "@/lib/generated/v1betaApi/v1betaApiComponents";

import type { FileCapability } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

interface FileCapabilitiesContextType {
  capabilities: FileCapability[];
  isLoading: boolean;
  /**
   * The answer has come. Unlike `!isLoading` it stays false while the request
   * waits for the network, when nothing is known about the types yet.
   */
  isLoaded?: boolean;
  error: unknown;
}

const FileCapabilitiesContext = createContext<
  FileCapabilitiesContextType | undefined
>(undefined);

export function FileCapabilitiesProvider({
  children,
}: {
  children: ReactNode;
}) {
  const { data, isLoading, error } = useFileCapabilities(
    {},
    {
      staleTime: Infinity, // File capabilities don't change during session
      retry: 1,
      refetchOnWindowFocus: false, // No need to refetch
    },
  );

  // Memoize capabilities array to prevent creating new array on every render
  const capabilities = useMemo(() => data ?? [], [data]);

  // Memoize context value to prevent unnecessary rerenders of consumers
  const value = useMemo(
    () => ({
      capabilities,
      isLoading,
      isLoaded: data !== undefined,
      error,
    }),
    [capabilities, isLoading, data, error],
  );

  return (
    <FileCapabilitiesContext.Provider value={value}>
      {children}
    </FileCapabilitiesContext.Provider>
  );
}

export function useFileCapabilitiesContext() {
  const context = useContext(FileCapabilitiesContext);
  if (!context) {
    throw new Error(
      "useFileCapabilitiesContext must be used within FileCapabilitiesProvider",
    );
  }
  return context;
}
