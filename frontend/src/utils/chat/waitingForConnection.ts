import { t } from "@lingui/core/macro";

/**
 * The note on an answer's thinking placeholder while its send waits for the
 * network to go again.
 */
export const waitingForConnectionText = (): string =>
  t`Waiting for the connection…`;
