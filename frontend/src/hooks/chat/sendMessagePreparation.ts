import type { ActionFacetRequest } from "@/lib/generated/v1betaApi/v1betaApiSchemas";

/**
 * Host work that has to finish before the request is built but must not delay
 * the optimistic message, e.g. capturing the open Office document.
 */
export interface SendMessagePreparation {
  /** Shown on the pending reply while `run` is in flight. */
  label?: string;
  /** Resolving null drops the send and removes the optimistic message. */
  run: (
    signal: AbortSignal,
  ) => Promise<{ actionFacet?: ActionFacetRequest } | null>;
  /** Called once when the send is dropped before it reaches the server. */
  onAbandoned?: () => void;
}

/**
 * What a host put into a send by itself rather than what the person chose,
 * e.g. an email thread uploaded again under a new id. Left out when a re-Send
 * of a returned message is told apart from a new one; without it every file
 * and the action facet count.
 */
export interface SendHostMadeParts {
  /** Files the host uploaded for this send itself. */
  fileIds?: string[];
  /** The action facet is the host's own, built again for each send. */
  actionFacet?: boolean;
  /**
   * The person's choices on the host's side, e.g. which mail and attachments
   * go along, told by the host's own stable ids: another choice is another
   * message, even where the host-made files look alike.
   */
  choiceKey?: string;
}
