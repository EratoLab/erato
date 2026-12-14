import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { ReactNode } from "react";

/** A wrapper with a fresh query cache, for code under test that needs one. */
export function queryClientWrapper() {
  const client = new QueryClient();
  return function QueryClientWrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
  };
}
