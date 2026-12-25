import { ChatInputControlsProvider } from "@/components/ui/Chat/ChatInputControlsContext";
import { MessageContent } from "@/components/ui/Message/MessageContent";
import { encodeLine } from "@/lib/shell/maps/encodedLine";
import { StaticFeatureConfigProvider } from "@/providers/FeatureConfigProvider";

import type { ChatInputControls } from "@/components/ui/Chat/ChatInputControlsContext";
import type { ContentPart } from "@/lib/generated/v1betaApi/v1betaApiSchemas";
import type {
  MapsPath,
  MapsPin,
  MapsRenderParams,
} from "@/lib/shell/contract/maps";
import type { Decorator, Meta, StoryObj } from "@storybook/react";

/** How the story's stand-in app answers `maps.render`. */
type FakeShell = "draws" | "fails" | "none";

/** A still map like the app's: streets, the route line, and where each pin is. */
function fakeRender({
  pins,
  path,
  width,
  height,
  appearance,
}: MapsRenderParams) {
  const points = [
    ...pins.map((pin): [number, number] => [pin.latitude, pin.longitude]),
    ...(path ?? []).map(([latitude, longitude]): [number, number] => [
      latitude,
      longitude,
    ]),
  ];
  const latitudes = points.map(([latitude]) => latitude);
  const longitudes = points.map(([, longitude]) => longitude);
  const [south, north] = [Math.min(...latitudes), Math.max(...latitudes)];
  const [west, east] = [Math.min(...longitudes), Math.max(...longitudes)];
  const pad = 48;
  const place = ([latitude, longitude]: [number, number]) => ({
    x: pad + ((longitude - west) / (east - west || 1)) * (width - 2 * pad),
    y: pad + ((north - latitude) / (north - south || 1)) * (height - 2 * pad),
  });
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const context = canvas.getContext("2d");
  if (context) {
    const dark = appearance === "dark";
    context.scale(2, 2);
    context.fillStyle = dark ? "#1f2328" : "#f2efe9";
    context.fillRect(0, 0, width, height);
    context.strokeStyle = dark ? "#3a4048" : "#ffffff";
    context.lineWidth = 6;
    for (let x = -height; x < width; x += 70) {
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x + height, height);
      context.stroke();
    }
    context.fillStyle = dark ? "#23424f" : "#aadaff";
    context.fillRect(width * 0.62, height * 0.55, width * 0.3, height * 0.35);
    if (path) {
      context.strokeStyle = "#1a73e8";
      context.lineWidth = 5;
      context.beginPath();
      path.forEach(([latitude, longitude], index) => {
        const { x, y } = place([latitude, longitude]);
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
    }
  }
  return {
    image: canvas.toDataURL("image/jpeg", 0.8),
    pins: pins.map((pin: MapsPin) => ({
      id: pin.id,
      ...place([pin.latitude, pin.longitude]),
    })),
  };
}

const installFakeShell = (kind: FakeShell) => {
  if (kind === "none") {
    delete window.ERATO_SHELL;
    return;
  }
  window.ERATO_SHELL = {
    contract: 1,
    capabilities: { maps: 1 },
    request: (method: string, params?: unknown) => {
      if (method === "maps.render")
        return kind === "draws"
          ? new Promise((resolve) =>
              setTimeout(() => {
                resolve(fakeRender(params as MapsRenderParams));
              }, 300),
            )
          : Promise.reject({ code: "tooLarge", message: "Over the budget" });
      if (method === "maps.show") return Promise.resolve({ ask: null });
      return Promise.reject({ code: "unknownMethod", message: method });
    },
    on: () => () => {},
  };
};

const controls: ChatInputControls = {
  setDraftMessage: () => {},
  appendToDraft: () => {},
  focusInput: () => {},
  setSelectedFacetIds: () => {},
  setSelectedChatProviderId: () => {},
  toggleFacetId: () => {},
  addUploadedFiles: () => {},
  removeUploadedFiles: () => {},
  clearQueuedMessage: () => {},
};

const withMaps: Decorator = (Story, context) => {
  installFakeShell(
    (context.parameters as { fakeShell?: FakeShell }).fakeShell ?? "draws",
  );
  return (
    <StaticFeatureConfigProvider
      config={{ clientTools: { namespaces: ["maps"] } }}
    >
      <ChatInputControlsProvider value={controls}>
        <div style={{ width: "min(640px, 100vw)", padding: 16 }}>
          <Story />
        </div>
      </ChatInputControlsProvider>
    </StaticFeatureConfigProvider>
  );
};

const place = (
  id: string,
  name: string,
  latitude: number,
  longitude: number,
  extra: Record<string, unknown> = {},
) => ({
  id,
  name,
  found: true,
  latitude,
  longitude,
  precision: "place",
  ...extra,
});

const placesCall = (places: unknown[], title?: string): ContentPart[] => [
  {
    content_type: "tool_use",
    status: "success",
    tool_call_id: `places-${places.length}`,
    tool_name: "show_places",
    display: { client_namespace: "maps", description_truncated: false },
    input: {},
    output: { status: "success", result: { title, places, summary: "" } },
  } as unknown as ContentPart,
  {
    content_type: "text",
    text: "Both are within a short walk of the office.",
  },
];

const PATH: MapsPath = [
  [52.5251, 13.3694],
  [52.5203, 13.3698],
  [52.5145, 13.3501],
  [52.5079, 13.3573],
  [52.5016, 13.3555],
];

const routeCall: ContentPart[] = [
  {
    content_type: "tool_use",
    status: "success",
    tool_call_id: "route",
    tool_name: "show_route",
    display: { client_namespace: "maps", description_truncated: false },
    input: {
      from: { name: "Berlin Hauptbahnhof" },
      to: { name: "Café Einstein Stammhaus" },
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
          latitude: 52.5251,
          longitude: 13.3694,
        },
        to: { id: "to", found: true, latitude: 52.5016, longitude: 13.3555 },
        meters: 3240,
        seconds: 2580,
        line: encodeLine(PATH),
      },
    },
  } as unknown as ContentPart,
];

const TRIP_PINS = [
  { id: "o", name: "Starnberg", latitude: 47.9988, longitude: 11.3399 },
  { id: "c1", name: "Partnachklamm", latitude: 47.4669, longitude: 11.1166 },
  { id: "c2", name: "Eibsee", latitude: 47.4567, longitude: 10.9732 },
  {
    id: "c3",
    name: "Schloss Neuschwanstein",
    latitude: 47.5576,
    longitude: 10.7498,
  },
];

/** A `plan_trip` call: the best tour in the result, its map in the view. */
const tripCall: ContentPart[] = [
  {
    content_type: "tool_use",
    status: "success",
    tool_call_id: "trip",
    tool_name: "plan_trip",
    display: { client_namespace: "maps", description_truncated: false },
    input: {},
    output: {
      status: "success",
      result: {
        assumptions: { date: "2026-12-26", mode: "driving" },
        tours: [
          {
            stops: [
              { name: "Partnachklamm" },
              { name: "Eibsee" },
              { name: "Schloss Neuschwanstein" },
            ],
            timetable: [
              { event: "leave", at: "09:00", place: "Starnberg" },
              {
                event: "stop",
                at: "10:06",
                until: "11:06",
                place: "Partnachklamm",
              },
              { event: "stop", at: "11:19", until: "12:49", place: "Eibsee" },
              {
                event: "stop",
                at: "13:10",
                until: "15:10",
                place: "Schloss Neuschwanstein",
              },
              { event: "break", at: "15:55", until: "16:10" },
              { event: "back", at: "16:19", place: "Starnberg" },
            ],
            drivingMinutes: 169,
            km: 206,
            backAt: "16:19",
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
        pins: TRIP_PINS,
        path: [
          ...TRIP_PINS.map(({ latitude, longitude }): [number, number] => [
            latitude,
            longitude,
          ]),
          [47.9988, 11.3399],
        ],
      },
    },
  } as unknown as ContentPart,
  {
    content_type: "text",
    text: "The first tour fits before sunset with an hour to spare.",
  },
];

const TWO = [
  place("p1", "Café Einstein Stammhaus", 52.5016, 13.3555),
  place("p2", "Zum Wildschütz", 52.4986, 13.4183, { precision: "address" }),
  { id: "p3", name: "Seehaus", found: false, reason: "notFound" },
];

const meta = {
  title: "Chat/MapCallCard",
  component: MessageContent,
  decorators: [withMaps],
  parameters: {
    docs: {
      description: {
        component:
          "A maps call (`show_places`, `show_route`, `plan_trip`) in its message, with a stand-in for the mobile app's `maps` capability. The app draws the still map; the page draws pins, labels and badges over it, and opens the map full screen on a tap. Without the app, or when the app cannot draw, the card lists links.",
      },
    },
  },
  args: { content: placesCall(TWO, "Cafés"), messageId: "story-message" },
} satisfies Meta<typeof MessageContent>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Places: Story = {};

export const PlacesDark: Story = { globals: { theme: "dark" } };

export const Narrow: Story = {
  decorators: [
    (Story) => (
      <div style={{ width: 320 }}>
        <Story />
      </div>
    ),
  ],
};

/** Pins close together: labels move around them, cut short or leave out. */
export const CollidingLabels: Story = {
  args: {
    content: placesCall([
      place("p1", "Café Einstein Stammhaus", 52.5016, 13.3555),
      place("p2", "Café am Neuen See", 52.5103, 13.3437),
      place("p3", "Zollpackhof", 52.5212, 13.3665),
      place("p4", "Brauhaus Lemke am Hauptbahnhof", 52.5235, 13.3682),
      place("p5", "Paris Bar", 52.5049, 13.3247),
      place("p6", "Borchardt", 52.5136, 13.3896),
      place("p7", "Lutter & Wegner", 52.5127, 13.3913),
    ]),
  },
};

export const Ratings: Story = {
  args: {
    content: placesCall([
      place("p1", "Café Einstein Stammhaus", 52.5016, 13.3555, {
        rating: 4.4,
        rating_source: "Google",
      }),
      place("p2", "Zum Wildschütz", 52.4986, 13.4183, {
        rating: 4.7,
        rating_source: "Tripadvisor",
      }),
    ]),
  },
};

export const RouteBadge: Story = { args: { content: routeCall } };

export const RouteBadgeDark: Story = {
  args: { content: routeCall },
  globals: { theme: "dark" },
};

/** `plan_trip`: the best tour's map and its timetable. */
export const DayTrip: Story = { args: { content: tripCall } };

export const DayTripDark: Story = {
  args: { content: tripCall },
  globals: { theme: "dark" },
};

export const DayTripInTheBrowser: Story = {
  args: { content: tripCall },
  parameters: { fakeShell: "none" },
};

export const RenderFailure: Story = { parameters: { fakeShell: "fails" } };

export const InTheBrowser: Story = { parameters: { fakeShell: "none" } };

export const RouteInTheBrowser: Story = {
  args: { content: routeCall },
  parameters: { fakeShell: "none" },
};
