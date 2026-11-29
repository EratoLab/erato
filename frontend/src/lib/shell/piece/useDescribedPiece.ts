import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { hostShellWithCapability } from "@/lib/hostShell";
import { payloadField } from "@/lib/shell/contract/shellPayload";
import {
  drawnShellIcon,
  drawShellIcon,
  drawShellIcons,
  ICON_WAIT_MS,
} from "@/lib/shell/icons/drawShellIcon";
import { drawIcons, namedIcons } from "@/lib/shell/icons/namedIcons";

import type { HostShell } from "@/lib/hostShell";

export interface DescribedPieceOptions<Described> {
  /** The capability's name; its calls are `<capability>.set` and `.hide`. */
  capability: string;
  version: number;
  /**
   * The piece with its icons named (`Named<…>`), or null while the page
   * shows its web piece. Pass the same object while nothing changed.
   */
  described: Described | null;
  /** The piece's events by name, while the shell offers it. */
  events?: Readonly<Record<string, (payload: unknown) => void>>;
}

export interface DescribedPiece {
  /** The app draws the piece now: the page shows its web one only otherwise. */
  drawn: boolean;
  /** The shell, for the piece's other calls, where it offers the piece. */
  shell: HostShell | null;
}

/**
 * A piece the page describes and the app draws: the description goes to
 * the app with its icons drawn, again whenever it changes or a late icon is
 * drawn, and goes away when it turns null or the page leaves. Where the app
 * answers `unsupported` the page keeps its web piece for good; where it
 * refuses (the page not on screen) the next description tries again.
 */
export function useDescribedPiece<Described>({
  capability,
  version,
  described,
  events,
}: DescribedPieceOptions<Described>): DescribedPiece {
  const [shell] = useState(() => hostShellWithCapability(capability, version));
  const [drawn, setDrawn] = useState(false);
  const [session] = useState(() =>
    shell ? new PieceSession(shell, capability, setDrawn) : null,
  );

  useEffect(() => {
    void session?.describe(described);
  }, [session, described]);
  useEffect(() => () => session?.dispose(), [session]);

  const handlers = useRef(events);
  useLayoutEffect(() => {
    handlers.current = events;
  });
  const names = Object.keys(events ?? {})
    .sort()
    .join("\n");
  useEffect(() => {
    if (!shell || !names) return;
    const offs = names
      .split("\n")
      .map((name) =>
        shell.on(name, (payload) => handlers.current?.[name]?.(payload)),
      );
    return () => offs.forEach((off) => off());
  }, [shell, names]);

  return { drawn: shell !== null && drawn, shell };
}

class PieceSession {
  /** The drawn description last sent, while the app may draw it. */
  private sent = "";
  /** The app does not draw this page's piece: its web piece stays. */
  private refused = false;
  private shown = false;
  /** Ends what an older description still had on its way. */
  private generation = 0;

  constructor(
    private readonly shell: HostShell,
    private readonly capability: string,
    private readonly setDrawn: (drawn: boolean) => void,
  ) {}

  async describe(described: unknown) {
    const generation = ++this.generation;
    if (described === null || described === undefined) {
      this.hide();
      return;
    }
    if (this.refused) return;
    const icons = namedIcons(described);
    await drawShellIcons(icons, ICON_WAIT_MS);
    if (generation !== this.generation) return;
    const first = this.send(described);
    // An icon drawn after the wait goes in a description sent again.
    void Promise.all(icons.map(drawShellIcon)).then(() => {
      if (generation !== this.generation || this.refused) return;
      if (PieceSession.wire(described).json !== first) this.send(described);
    });
  }

  dispose() {
    this.generation += 1;
    this.hide();
  }

  private static wire(described: unknown) {
    const wire = drawIcons(described, drawnShellIcon);
    return { wire, json: JSON.stringify(wire) };
  }

  /** Sends the description as drawn now, unless it went already; its JSON. */
  private send(described: unknown): string {
    const { wire, json } = PieceSession.wire(described);
    if (json === this.sent) return json;
    this.sent = json;
    this.shown = true;
    this.shell.request(`${this.capability}.set`, wire).then(
      (answer) => {
        if (json !== this.sent) return;
        const set = payloadField(answer, "set");
        if (set === true) {
          this.setDrawn(true);
          return;
        }
        if (set === false) this.refused = true;
        this.forget();
      },
      () => {
        if (json === this.sent) this.forget();
      },
    );
    return json;
  }

  /** The app draws nothing of the piece now; the page shows its own. */
  private forget() {
    this.sent = "";
    this.shown = false;
    this.setDrawn(false);
  }

  private hide() {
    if (!this.shown) return;
    this.forget();
    void this.shell.request(`${this.capability}.hide`).catch(() => {});
  }
}
