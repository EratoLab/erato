import { i18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { ThemeProvider } from "@/components/providers/ThemeProvider";
import { ChatInputControlsProvider } from "@/components/ui/Chat/ChatInputControlsContext";
import { encodeLine } from "@/lib/shell/maps/encodedLine";
import { messages as enMessages } from "@/locales/en/messages.json";
import { StaticFeatureConfigProvider } from "@/providers/FeatureConfigProvider";
import {
  installHostShell,
  removeHostShell,
  shellAnswers,
} from "@/test/hostShellStub";

import { MessageContent } from "./MessageContent";

import type { ChatInputControls } from "@/components/ui/Chat/ChatInputControlsContext";
import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type { Messages } from "@lingui/core";

beforeAll(() => {
  i18n.load("en", enMessages as unknown as Messages);
  i18n.activate("en");
});

const IMAGE = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==";

const placesResult = {
  title: "Lunch",
  places: [
    {
      id: "p1",
      name: "Zum Wildschütz",
      found: true,
      latitude: 52.49,
      longitude: 13.41,
    },
    {
      id: "p2",
      name: "Ahoy",
      found: true,
      latitude: 52.5,
      longitude: 13.4,
      precision: "address",
      rating: 4.4,
      rating_source: "Google",
    },
    { id: "p3", name: "Seehaus", found: false, reason: "notFound" },
  ],
  summary: "",
};

const mapsCall = (overrides: Record<string, unknown> = {}): ContentPart =>
  ({
    content_type: "tool_use",
    status: "success",
    tool_call_id: "call-map",
    tool_name: "show_places",
    display: { client_namespace: "maps", description_truncated: false },
    input: {},
    output: { status: "success", result: placesResult },
    started_at: "2026-12-22T10:00:00Z",
    ended_at: "2026-12-22T10:00:02Z",
    ...overrides,
  }) as unknown as ContentPart;

const searchCall = {
  content_type: "tool_use",
  status: "success",
  tool_call_id: "call-search",
  tool_name: "search",
  input: null,
  output: null,
} as ContentPart;

const controls = (): ChatInputControls => ({
  setDraftMessage: vi.fn(),
  appendToDraft: vi.fn(),
  focusInput: vi.fn(),
  setSelectedFacetIds: vi.fn(),
  setSelectedChatProviderId: vi.fn(),
  toggleFacetId: vi.fn(),
  addUploadedFiles: vi.fn(),
  removeUploadedFiles: vi.fn(),
  clearQueuedMessage: vi.fn(),
});

const renderMessage = (
  content: ContentPart[],
  {
    namespaces = ["maps"],
    readOnly = false,
    inputControls = controls(),
  }: {
    namespaces?: string[];
    readOnly?: boolean;
    inputControls?: ChatInputControls;
  } = {},
) => {
  const ui = (parts: ContentPart[]) => (
    <I18nProvider i18n={i18n}>
      <QueryClientProvider client={new QueryClient()}>
        <StaticFeatureConfigProvider config={{ clientTools: { namespaces } }}>
          <ThemeProvider enableCustomTheme={false}>
            <ChatInputControlsProvider value={inputControls}>
              <MessageContent
                content={parts}
                messageId="message-1"
                readOnly={readOnly}
              />
            </ChatInputControlsProvider>
          </ThemeProvider>
        </StaticFeatureConfigProvider>
      </QueryClientProvider>
    </I18nProvider>
  );
  const view = render(ui(content));
  return {
    ...view,
    update: (parts: ContentPart[]) => {
      view.rerender(ui(parts));
    },
  };
};

const drawingShell = () =>
  installHostShell(
    { maps: 1 },
    shellAnswers({
      "maps.render": {
        image: IMAGE,
        pins: [
          { id: "p1", x: 120, y: 100 },
          { id: "p2", x: 220, y: 140 },
        ],
      },
      "maps.show": { ask: "p2" },
    }),
  );

const traceShown = () => screen.queryAllByTestId("tool-call-item").length > 0;
const openMap = () =>
  screen.queryByRole("button", { name: /^Map of Zum Wildschütz and Ahoy/ });

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: 360,
    bottom: 220,
    width: 360,
    height: 220,
    toJSON: () => ({}),
  });
});

afterEach(() => {
  removeHostShell();
  vi.restoreAllMocks();
});

describe("a maps call in its message", () => {
  it("draws the app's map and hides a trace of only that call", async () => {
    const request = drawingShell();
    renderMessage([mapsCall()]);

    await waitFor(() => {
      expect(openMap()).toBeInTheDocument();
    });
    expect(openMap()!.querySelector("img")).toHaveAttribute("src", IMAGE);
    expect(request).toHaveBeenCalledWith(
      "maps.render",
      expect.objectContaining({
        width: 360,
        height: 220,
        appearance: "light",
        reserved: [{ x: 312, y: 0, width: 48, height: 48 }],
      }),
    );
    await waitFor(() => {
      expect(traceShown()).toBe(false);
    });
    expect(
      screen.getByText("Shown at their address: Ahoy"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Not found on the map: Seehaus"),
    ).toBeInTheDocument();
    expect(screen.getByText("Ratings: Google")).toBeInTheDocument();
  });

  it("is one tab stop", async () => {
    drawingShell();
    const { container } = renderMessage([mapsCall()]);
    await waitFor(() => {
      expect(openMap()).toBeInTheDocument();
    });
    const card = container.querySelector('[data-testid="map-call-card"]');
    expect(card?.querySelectorAll("button, a, [tabindex]")).toHaveLength(1);
  });

  it("draws the map once while later chunks stream in", async () => {
    const request = drawingShell();
    const { update } = renderMessage([mapsCall()]);
    await waitFor(() => {
      expect(openMap()).toBeInTheDocument();
    });
    update([mapsCall(), { content_type: "text", text: "Both are" }]);
    update([
      JSON.parse(JSON.stringify(mapsCall())) as ContentPart,
      { content_type: "text", text: "Both are close by." },
    ]);
    await screen.findByText("Both are close by.");
    expect(
      request.mock.calls.filter(([method]) => method === "maps.render"),
    ).toHaveLength(1);
  });

  it("puts the chosen place's name in the composer, without sending", async () => {
    drawingShell();
    const inputControls = controls();
    renderMessage([mapsCall()], { inputControls });
    await waitFor(() => {
      expect(openMap()).toBeInTheDocument();
    });
    fireEvent.click(openMap()!);
    await waitFor(() => {
      expect(inputControls.appendToDraft).toHaveBeenCalledWith("Ahoy", {
        emptyLineAfter: false,
      });
    });
  });

  it("offers no full-screen map in a shared view", async () => {
    drawingShell();
    renderMessage([mapsCall()], { readOnly: true });
    expect(await screen.findByRole("img")).toHaveAccessibleName(
      /^Map of Zum Wildschütz and Ahoy/,
    );
    expect(openMap()).not.toBeInTheDocument();
  });

  it("keeps the trace beside other steps", async () => {
    drawingShell();
    renderMessage([searchCall, mapsCall()]);
    await waitFor(() => {
      expect(openMap()).toBeInTheDocument();
    });
    expect(traceShown()).toBe(true);
  });

  it("keeps the trace while the call runs, and draws no card", () => {
    const request = drawingShell();
    renderMessage([mapsCall({ status: "in_progress", output: null })]);
    expect(traceShown()).toBe(true);
    expect(screen.queryByTestId("map-call-card")).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it("keeps the trace of a failed call, and draws no card", () => {
    drawingShell();
    renderMessage([
      mapsCall({
        status: "error",
        output: { status: "error", error: "Maps are not available" },
      }),
    ]);
    expect(traceShown()).toBe(true);
    expect(screen.queryByTestId("map-call-card")).not.toBeInTheDocument();
  });

  it("draws nothing for a tool of the same name in another namespace", () => {
    drawingShell();
    renderMessage([
      mapsCall({
        display: { client_namespace: "other", description_truncated: false },
      }),
    ]);
    expect(screen.queryByTestId("map-call-card")).not.toBeInTheDocument();
  });

  it("does not let a hostile output break the message", () => {
    drawingShell();
    renderMessage([
      mapsCall({
        output: {
          status: "success",
          result: {
            places: [{ id: "p1", name: { toString: 1 }, found: true }],
          },
        },
      }),
      { content_type: "text", text: "Still here." },
    ]);
    expect(screen.getByText("Still here.")).toBeInTheDocument();
    expect(screen.queryByTestId("map-call-card")).not.toBeInTheDocument();
  });

  it("lists links when the app cannot draw the map, and keeps the trace", async () => {
    installHostShell(
      { maps: 1 },
      shellAnswers({ "maps.render": { unsupported: ["reserved"] } }),
    );
    renderMessage([mapsCall()]);
    expect(
      await screen.findByRole("link", { name: "Zum Wildschütz" }),
    ).toHaveAttribute("href", expect.stringContaining("maps.apple.com"));
    expect(traceShown()).toBe(true);
  });

  it("asks nothing of the app once the server no longer has the maps tools", () => {
    const request = drawingShell();
    renderMessage([mapsCall()], { namespaces: [] });
    expect(screen.getByRole("link", { name: "Ahoy" })).toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
    expect(traceShown()).toBe(true);
  });

  it("lists links in a browser", () => {
    renderMessage([mapsCall()]);
    expect(screen.getByRole("link", { name: "Ahoy" })).toBeInTheDocument();
    expect(screen.getByText("Rated 4.4 of 5")).toBeInTheDocument();
  });
});

describe("a route in its message", () => {
  const routeCall = (): ContentPart =>
    mapsCall({
      tool_call_id: "call-route",
      tool_name: "show_route",
      input: {
        from: { name: "Hauptbahnhof" },
        to: { name: "Ahoy" },
        mode: "walking",
      },
      output: {
        status: "success",
        result: {
          found: true,
          mode: "walking",
          from: {
            id: "from",
            found: true,
            name: "Berlin Hbf",
            latitude: 52.52,
            longitude: 13.37,
          },
          to: { id: "to", found: true, latitude: 52.5, longitude: 13.4 },
          meters: 3200,
          seconds: 2580,
          line: encodeLine([
            [52.52, 13.37],
            [52.5, 13.4],
          ]),
        },
      },
    });

  it("names its ends as the model did, with its time and length", async () => {
    const request = installHostShell(
      { maps: 1 },
      shellAnswers({
        "maps.render": {
          image: IMAGE,
          pins: [
            { id: "from", x: 60, y: 60 },
            { id: "to", x: 300, y: 180 },
          ],
        },
      }),
    );
    renderMessage([routeCall()]);
    expect(
      await screen.findByRole("button", {
        name: "Route from Hauptbahnhof to Ahoy, On foot: 43 min · 3.2 km. Open it full screen.",
      }),
    ).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith(
      "maps.render",
      expect.objectContaining({
        path: [
          [52.52, 13.37],
          [52.5, 13.4],
        ],
      }),
    );
  });

  it("links to directions without the app", () => {
    renderMessage([routeCall()]);
    expect(
      screen.getByRole("link", { name: "Hauptbahnhof to Ahoy" }),
    ).toHaveAttribute("href", expect.stringContaining("dirflg=w"));
  });
});

const tripPins = [
  { id: "o", name: "Starnberg", latitude: 47.9988, longitude: 11.3399 },
  { id: "c1", name: "Eibsee", latitude: 47.4567, longitude: 10.9732 },
  { id: "c2", name: "Partnachklamm", latitude: 47.4669, longitude: 11.1166 },
];

const tripCall = (): ContentPart =>
  mapsCall({
    tool_call_id: "call-trip",
    tool_name: "plan_trip",
    input: {},
    output: {
      status: "success",
      result: {
        assumptions: { mode: "driving", date: "2026-12-26" },
        tours: [
          {
            stops: [{ name: "Eibsee" }, { name: "Partnachklamm" }],
            timetable: [
              { event: "leave", at: "09:00", place: "Starnberg" },
              { event: "stop", at: "10:10", until: "11:40", place: "Eibsee" },
              { event: "break", at: "11:50", until: "12:05" },
              {
                event: "stop",
                at: "12:20",
                until: "13:20",
                place: "Partnachklamm",
              },
              { event: "back", at: "14:30", place: "Starnberg" },
            ],
            drivingMinutes: 150,
            km: 180,
            backAt: "14:30",
            warnings: [],
          },
        ],
        left: [],
        summary: "",
      },
    },
    result_details: {
      view_output: {
        mode: "driving",
        pins: tripPins,
        path: [
          [47.9988, 11.3399],
          [47.4567, 10.9732],
          [47.4669, 11.1166],
          [47.9988, 11.3399],
        ],
      },
    },
  });

describe("a day trip in its message", () => {
  it("draws the best tour from the call's view and lists its timetable", async () => {
    const request = installHostShell(
      { maps: 2 },
      shellAnswers({
        "maps.render": {
          image: IMAGE,
          pins: [
            { id: "o", x: 300, y: 40 },
            { id: "c1", x: 100, y: 180 },
            { id: "c2", x: 160, y: 170 },
          ],
        },
      }),
    );
    renderMessage([tripCall()]);
    expect(
      await screen.findByRole("button", {
        name: "Day trip from Starnberg to Eibsee and Partnachklamm: 2 hr 30 min driving · 180 km. Open it full screen.",
      }),
    ).toBeInTheDocument();
    expect(request).toHaveBeenCalledWith(
      "maps.render",
      expect.objectContaining({
        pins: tripPins,
        path: expect.arrayContaining([[47.4567, 10.9732]]),
      }),
    );
    const timetable = screen.getByRole("list", { name: "Timetable" });
    expect(
      Array.from(timetable.querySelectorAll("li")).map((row) =>
        row.textContent.replace(/\s/g, " "),
      ),
    ).toEqual([
      "9:00 AMLeave Starnberg",
      "10:10 AM–11:40 AMEibsee",
      "11:50 AM–12:05 PMBreak, 15 min",
      "12:20 PM–1:20 PMPartnachklamm",
      "2:30 PMBack in Starnberg",
    ]);
    await waitFor(() => {
      expect(traceShown()).toBe(false);
    });
  });

  it("shows only the answer's last plan when it planned again", async () => {
    installHostShell(
      { maps: 2 },
      shellAnswers({
        "maps.render": { image: IMAGE, pins: [{ id: "o", x: 300, y: 40 }] },
      }),
    );
    const second = tripCall() as Extract<
      ContentPart,
      { content_type: "tool_use" }
    >;
    renderMessage([tripCall(), { ...second, tool_call_id: "call-trip-2" }]);
    await waitFor(() => {
      expect(screen.getAllByTestId("map-call-card")).toHaveLength(1);
    });
    expect(screen.getAllByTestId("trip-timetable")).toHaveLength(1);
  });

  it("numbers the days and names the night of a trip of two days", () => {
    installHostShell({ maps: 2 }, shellAnswers({}));
    const trip = tripCall() as Extract<
      ContentPart,
      { content_type: "tool_use" }
    >;
    const output = trip.output as unknown as {
      result: { tours: Record<string, unknown>[] };
    };
    output.result.tours[0] = {
      ...output.result.tours[0],
      timetable: [
        { day: 1, event: "leave", at: "09:00", place: "Starnberg" },
        { day: 1, event: "stop", at: "10:10", until: "11:40", place: "Eibsee" },
        { day: 1, event: "night", at: "11:40", place: "Eibsee" },
        { day: 2, event: "leave", at: "09:00", place: "Eibsee" },
        {
          day: 2,
          event: "stop",
          at: "09:20",
          until: "10:20",
          place: "Partnachklamm",
        },
        { day: 2, event: "back", at: "11:30", place: "Venice" },
      ],
    };
    renderMessage([trip]);
    const timetable = screen.getByRole("list", { name: "Timetable" });
    expect(
      Array.from(timetable.querySelectorAll("li")).map((row) =>
        row.textContent.replace(/\s/g, " "),
      ),
    ).toEqual([
      "Day 1",
      "9:00 AMLeave Starnberg",
      "10:10 AM–11:40 AMEibsee",
      "11:40 AMNight in Eibsee",
      "Day 2",
      "9:00 AMLeave Eibsee",
      "9:20 AM–10:20 AMPartnachklamm",
      "11:30 AMArrive in Venice",
    ]);
  });

  it("keeps a travel_times call in the trace, with no card", () => {
    renderMessage([
      mapsCall({
        tool_call_id: "call-times",
        tool_name: "travel_times",
        output: { status: "success", result: { rows: [], summary: "" } },
      }),
    ]);
    expect(screen.queryByTestId("map-call-card")).not.toBeInTheDocument();
    expect(traceShown()).toBe(true);
  });
});
