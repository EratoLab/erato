import { FrontendRequestError } from "@/utils/errorReport";

/** Counts the resends of a request (1, 2, …); the first send has none. */
export const RESEND_HEADER = "X-Erato-Resend";

/** A whole HTML page in place of the server's own text, as a sign-in gate or a proxy answers. */
export const isHtmlPage = (
  body: string,
  contentType: string | null | undefined,
): boolean =>
  body.trim().startsWith("<") || (contentType ?? "").includes("html");

/**
 * A gateway's error page in place of the server's answer: the request may
 * never have reached the server, so it counts as no answer. Our server's own
 * 503 (plain text or JSON) is an answer.
 */
export const isGatewayAnswer = (error: unknown): boolean => {
  const response = error instanceof FrontendRequestError && error.response;
  if (!response) return false;
  const { status, body = "", headers } = response;
  return (
    status === 502 ||
    status === 504 ||
    (status === 503 && isHtmlPage(body, headers?.["content-type"]))
  );
};
