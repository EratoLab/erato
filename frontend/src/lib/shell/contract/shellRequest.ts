import type { HostShell } from "@/lib/hostShell";

/** A contract's request: its method and, where it has them, its parameters. */
interface ContractRequest {
  method: string;
  params?: unknown;
}

/** A request's parameters as arguments: none, optional, or required. */
type ParamsOf<Request> = Request extends { params: infer Params }
  ? [params: Params]
  : "params" extends keyof Request
    ? [params?: Request[Extract<keyof Request, "params">]]
    : [];

/**
 * A capability's calls, each method's parameters typed by its contract
 * (`requestShell<ChatListPanelRequest>()`); a method without parameters
 * takes none.
 */
export const requestShell =
  <Request extends ContractRequest>() =>
  <Method extends Request["method"]>(
    shell: HostShell,
    method: Method,
    ...params: ParamsOf<Extract<Request, { method: Method }>>
  ): Promise<unknown> =>
    shell.request(method, ...params);
