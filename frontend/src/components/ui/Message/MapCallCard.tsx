import { useLingui } from "@lingui/react";
import clsx from "clsx";
import { Car, Expand, StarSolid, Train, Walking } from "iconoir-react";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { useOptionalTheme } from "@/components/providers/ThemeProvider";
import { useChatInputControls } from "@/components/ui/Chat/ChatInputControlsContext";
import { pinAt, placeLabels } from "@/lib/shell/maps/labelPlacement";
import {
  askDraftOf,
  directionsLink,
  pinsOfCall,
  placeLink,
  renderParamsOf,
  showParamsOf,
} from "@/lib/shell/maps/mapCalls";
import { mapsShell, renderMap, showMap } from "@/lib/shell/maps/mapsShell";
import {
  dayHeading,
  entryText,
  entryTime,
  openPlacesLabel,
  openRouteLabel,
  openTripLabel,
  placeStatusLines,
  ratedLabel,
  ratingSourcesLine,
  ratingText,
  routeMeasures,
  routeReasonText,
  routeTitle,
  timetableLabel,
  tripMeasures,
} from "@/lib/shell/maps/mapsTexts";

import type { HostShell } from "@/lib/hostShell";
import type { MapsArea, MapsMode, MapsPin } from "@/lib/shell/contract/maps";
import type { LabelSize, LabelSpot } from "@/lib/shell/maps/labelPlacement";
import type { MapCall } from "@/lib/shell/maps/mapCalls";
import type { RenderedMap } from "@/lib/shell/maps/mapsShell";
import type { ShownPlace, ShownTrip } from "@/lib/shell/maps/storedOutput";

const MAP_HEIGHT = 220;
const LABEL_MAX_WIDTH = 180;
const SHORT_LABEL_WIDTH = 104;
const EXPAND_SIZE = 32;
const INSET = 8;
/** The map provider's logo and legal link, which labels must not cover. */
const ATTRIBUTION: MapsArea = {
  x: 0,
  y: MAP_HEIGHT - 36,
  width: 100,
  height: 36,
};

const MODE_ICON: Record<MapsMode, typeof Car> = {
  driving: Car,
  walking: Walking,
  transit: Train,
};

export interface MapCallCardProps {
  toolCallId: string;
  call: MapCall;
  /** The server still configures the maps tools: only then may the app be asked. */
  configured: boolean;
  /** A shared view: no full-screen map and no asking in the chat. */
  readOnly?: boolean;
  /** Told once the map is drawn, not when the card fell back to links. */
  onDrawn?: (toolCallId: string) => void;
}

/**
 * A maps call in its message: the app's map of the places or the route,
 * opening full screen; where the app does not draw it, links to the
 * system's maps.
 */
export const MapCallCard = memo(function MapCallCard({
  toolCallId,
  call,
  configured,
  readOnly = false,
  onDrawn,
}: MapCallCardProps) {
  const { i18n } = useLingui();
  const locale = i18n.locale;
  const shell = configured ? mapsShell() : null;
  const [failed, setFailed] = useState(false);
  const pins = useMemo(() => pinsOfCall(call), [call]);
  const fail = useCallback(() => {
    setFailed(true);
  }, []);
  const drawn = useCallback(() => {
    onDrawn?.(toolCallId);
  }, [onDrawn, toolCallId]);

  const places = placesOfCall(call);
  const notes = [
    ...(call.kind === "route" ? [routeReasonText(call.shown)] : []),
    ...placeStatusLines(locale, places),
    ...(call.kind === "places" ? [ratingSourcesLine(locale, places)] : []),
  ].filter((line): line is string => !!line);

  return (
    <div className="my-3" data-testid="map-call-card">
      {shell && !failed && pins.length > 0 ? (
        <MapSnapshot
          shell={shell}
          call={call}
          pins={pins}
          interactive={!readOnly}
          onDrawn={drawn}
          onFailed={fail}
        />
      ) : (
        <MapLinks call={call} />
      )}
      {call.kind === "trip" && <TripTimetable trip={call.shown} />}
      {notes.map((note) => (
        <p key={note} className="mt-1 text-sm text-theme-fg-muted">
          {note}
        </p>
      ))}
    </div>
  );
});

/** The places a call names, in its order; a trip's from its pins. */
function placesOfCall(call: MapCall): ShownPlace[] {
  if (call.kind === "places") return call.shown.places;
  if (call.kind === "route")
    return [call.shown.from, ...call.shown.via, call.shown.to];
  return call.shown.pins.map((pin) => ({ ...pin, found: true }));
}

/** The best tour's timetable under its map, and its totals. */
function TripTimetable({ trip }: { trip: ShownTrip }) {
  const { i18n } = useLingui();
  const locale = i18n.locale;
  return (
    <div className="mt-2" data-testid="trip-timetable">
      <p className="text-sm font-medium text-theme-fg-primary">
        {tripMeasures(locale, trip)}
      </p>
      <ol
        aria-label={timetableLabel()}
        className="mt-1 space-y-0.5 text-sm text-theme-fg-secondary"
      >
        {trip.timetable.map((entry, index) => (
          <Fragment
            key={`${entry.event}-${entry.day ?? 1}-${entry.at}-${index}`}
          >
            {entry.day !== undefined &&
              entry.day !== trip.timetable.at(index - 1)?.day && (
                <li className="pt-1 font-medium text-theme-fg-primary">
                  {dayHeading(entry.day)}
                </li>
              )}
            <li
              className={clsx(
                "flex gap-3",
                entry.event === "break" && "text-theme-fg-muted",
              )}
            >
              <span className="shrink-0 tabular-nums">
                {entryTime(locale, entry)}
              </span>
              <span className="min-w-0 break-words">
                {entryText(locale, entry, trip.origin)}
              </span>
            </li>
          </Fragment>
        ))}
      </ol>
    </div>
  );
}

function RatingBadge({ rating }: { rating: number }) {
  const { i18n } = useLingui();
  const shown = ratingText(i18n.locale, rating);
  return (
    <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
      <StarSolid aria-hidden className="size-3 text-theme-warning-fg" />
      <span aria-hidden>{shown}</span>
      <span className="sr-only">{ratedLabel(shown)}</span>
    </span>
  );
}

/** The places or the route as links, where no map is drawn. */
function MapLinks({ call }: { call: MapCall }) {
  const { i18n } = useLingui();
  if (call.kind === "route") {
    const measures = routeMeasures(i18n.locale, call.shown);
    return (
      <p data-testid="map-call-links">
        <a
          href={directionsLink(call.shown)}
          target="_blank"
          rel="noreferrer noopener"
          className="text-theme-fg-accent underline"
        >
          {routeTitle(call.shown)}
        </a>
        {measures && <span className="text-theme-fg-muted"> · {measures}</span>}
      </p>
    );
  }
  const places = placesOfCall(call);
  return (
    <ul className="space-y-1" data-testid="map-call-links">
      {places.map((place) => (
        <li key={place.id} className="flex flex-wrap items-baseline gap-x-2">
          {place.found && place.latitude !== undefined ? (
            <a
              href={placeLink(place)}
              target="_blank"
              rel="noreferrer noopener"
              className="text-theme-fg-accent underline"
            >
              {place.name}
            </a>
          ) : (
            <span>{place.name}</span>
          )}
          {place.rating !== undefined && <RatingBadge rating={place.rating} />}
          {place.address && (
            <span className="text-sm text-theme-fg-muted">{place.address}</span>
          )}
          {place.note && (
            <span className="text-sm text-theme-fg-muted">{place.note}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

interface MapSnapshotProps {
  shell: HostShell;
  call: MapCall;
  pins: MapsPin[];
  interactive: boolean;
  onDrawn: () => void;
  onFailed: () => void;
}

interface Layout {
  width: number;
  badge?: MapsArea;
}

/** The app's still map, its pins and their labels drawn over it by the page. */
function MapSnapshot({
  shell,
  call,
  pins,
  interactive,
  onDrawn,
  onFailed,
}: MapSnapshotProps) {
  const { i18n } = useLingui();
  const locale = i18n.locale;
  const appearance = useOptionalTheme()?.effectiveTheme ?? "light";
  const { setDraftMessage, appendToDraft } = useChatInputControls();
  const boxRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLSpanElement>(null);
  const labelRefs = useRef(new Map<string, HTMLSpanElement>());
  const opening = useRef(false);
  const [layout, setLayout] = useState<Layout>();
  const [map, setMap] = useState<RenderedMap>();
  const [spots, setSpots] =
    useState<Record<string, (LabelSpot & LabelSize) | null>>();

  const measures =
    call.kind === "route"
      ? routeMeasures(locale, call.shown)
      : call.kind === "trip"
        ? tripMeasures(locale, call.shown)
        : undefined;
  const ModeIcon = call.kind === "places" ? null : MODE_ICON[call.shown.mode];
  const shownPlaces = useMemo(
    () =>
      new Map<string, ShownPlace>(
        placesOfCall(call).map((place) => [place.id, place]),
      ),
    [call],
  );
  const label =
    call.kind === "places"
      ? openPlacesLabel(
          locale,
          pins.map(({ name }) => name),
        )
      : call.kind === "route"
        ? openRouteLabel(call.shown, measures)
        : openTripLabel(locale, call.shown, measures ?? "");

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => {
      const width = Math.round(box.getBoundingClientRect().width);
      const badge = badgeRef.current;
      setLayout((current) =>
        current && Math.abs(current.width - width) <= 4
          ? current
          : {
              width,
              ...(badge
                ? {
                    badge: {
                      x: 0,
                      y: 0,
                      width: badge.offsetWidth + 2 * INSET,
                      height: badge.offsetHeight + 2 * INSET,
                    },
                  }
                : {}),
            },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => {
      observer.disconnect();
    };
  }, []);

  const reserved = useMemo<MapsArea[]>(
    () =>
      layout
        ? [
            {
              x: Math.max(0, layout.width - EXPAND_SIZE - 2 * INSET),
              y: 0,
              width: EXPAND_SIZE + 2 * INSET,
              height: EXPAND_SIZE + 2 * INSET,
            },
            ...(layout.badge ? [layout.badge] : []),
          ]
        : [],
    [layout],
  );

  useEffect(() => {
    if (!layout || layout.width < 40) return;
    const params = renderParamsOf(
      call,
      { width: layout.width, height: MAP_HEIGHT },
      appearance,
      reserved,
    );
    if (!params) {
      onFailed();
      return;
    }
    let cancelled = false;
    renderMap(shell, params).then(
      (rendered) => {
        if (cancelled) return;
        if (rendered && rendered.pins.length > 0) setMap(rendered);
        else onFailed();
      },
      () => {
        if (!cancelled) onFailed();
      },
    );
    return () => {
      cancelled = true;
    };
  }, [shell, call, layout, appearance, reserved, onFailed]);

  useEffect(() => {
    if (map) onDrawn();
  }, [map, onDrawn]);

  // Labels are measured at full length where they are drawn, then placed.
  useLayoutEffect(() => {
    if (!map || !layout) return;
    const sizes = new Map<string, LabelSize>();
    labelRefs.current.forEach((element, id) => {
      sizes.set(id, {
        width: Math.min(element.scrollWidth + 2, LABEL_MAX_WIDTH),
        height: element.offsetHeight,
      });
    });
    const placed = placeLabels({
      pins: map.pins,
      sizes,
      width: layout.width,
      height: MAP_HEIGHT,
      reserved: [...reserved, ATTRIBUTION],
      shortWidth: SHORT_LABEL_WIDTH,
    });
    setSpots(
      Object.fromEntries(
        Object.entries(placed).map(([id, spot]) => {
          const size = sizes.get(id);
          return [
            id,
            spot && size
              ? {
                  ...spot,
                  width: spot.short
                    ? Math.min(size.width, SHORT_LABEL_WIDTH)
                    : size.width,
                  height: size.height,
                }
              : null,
          ];
        }),
      ),
    );
  }, [map, layout, reserved]);

  const ask = (pinId: string) => {
    const place = shownPlaces.get(pinId);
    if (!place) return;
    const draft = askDraftOf(place.name);
    if (appendToDraft) appendToDraft(draft, { emptyLineAfter: false });
    else setDraftMessage(draft, { focus: true, onlyIfEmpty: true });
  };

  const open = (selected?: string) => {
    const params = showParamsOf(call, selected);
    if (!params || opening.current) return;
    opening.current = true;
    showMap(shell, params)
      .then(
        (chosen) => {
          if (chosen) ask(chosen);
        },
        () => {},
      )
      .finally(() => {
        opening.current = false;
      });
  };

  const image = map && (
    <img
      src={map.image}
      alt={interactive ? "" : label}
      className="block size-full object-cover"
      draggable={false}
    />
  );

  return (
    <div
      ref={boxRef}
      data-ui="map-call-snapshot"
      className="relative w-full overflow-hidden rounded-[var(--theme-radius-card)] bg-theme-bg-accent"
      style={{ height: MAP_HEIGHT }}
    >
      {!map && (
        <div
          aria-hidden
          className="absolute inset-0 animate-pulse motion-reduce:animate-none"
        />
      )}
      {map &&
        (interactive ? (
          <button
            type="button"
            aria-label={label}
            className="absolute inset-0 block size-full cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-theme-focus"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              open(
                event.detail === 0 || !spots
                  ? undefined
                  : pinAt(
                      event.clientX - box.left,
                      event.clientY - box.top,
                      map.pins,
                      spots,
                    ),
              );
            }}
          >
            {image}
          </button>
        ) : (
          <div className="absolute inset-0">{image}</div>
        ))}
      {map?.pins.map((placed) => {
        const place = shownPlaces.get(placed.id);
        if (!place) return null;
        const spot = spots?.[placed.id];
        return (
          <div key={placed.id} aria-hidden className="pointer-events-none">
            <span
              className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-theme-bg-primary bg-theme-fg-primary shadow"
              style={{ left: placed.x, top: placed.y }}
            />
            <span
              ref={(element) => {
                if (element) labelRefs.current.set(placed.id, element);
                else labelRefs.current.delete(placed.id);
              }}
              className={clsx(
                "absolute left-0 top-0 flex items-center gap-1 truncate whitespace-nowrap rounded-full bg-theme-bg-primary font-medium text-theme-fg-primary shadow-md",
                spot?.short ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-sm",
                !spot && "invisible",
              )}
              style={{
                maxWidth: spot?.short ? SHORT_LABEL_WIDTH : LABEL_MAX_WIDTH,
                ...(spot ? { left: spot.x, top: spot.y } : {}),
              }}
            >
              {place.rating !== undefined && (
                <RatingBadge rating={place.rating} />
              )}
              <span className="truncate">{place.name}</span>
            </span>
          </div>
        );
      })}
      {ModeIcon && measures && (
        <span
          ref={badgeRef}
          aria-hidden
          className="pointer-events-none absolute left-2 top-2 flex items-center gap-1.5 rounded-full bg-theme-bg-primary px-2.5 py-1 text-sm font-semibold text-theme-fg-primary shadow"
        >
          <ModeIcon className="size-4" />
          {measures}
        </span>
      )}
      {map && interactive && (
        <span
          aria-hidden
          className="pointer-events-none absolute right-2 top-2 flex size-8 items-center justify-center rounded-full bg-theme-bg-primary text-theme-fg-primary shadow"
        >
          <Expand className="size-4" />
        </span>
      )}
    </div>
  );
}
