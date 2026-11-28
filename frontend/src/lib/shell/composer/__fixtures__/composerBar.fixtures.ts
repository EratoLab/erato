/* eslint-disable lingui/no-unlocalized-strings -- fixture data standing in for what the page holds */
import { ADD_MENU_FIXTURES } from "@/lib/shell/menus/__fixtures__/addMenu.fixtures";
import { everyValue } from "@/utils/everyValue";

import type { ComposerCapturePhase } from "../composerControls";
import type {
  ComposerAudioStatus,
  ComposerQueueWait,
  ComposerSendLimit,
} from "../composerTexts";
import type { ComposerBarState, ComposerWebOnly } from "../describeComposerBar";

const LIGHT = { accent: "#1f6feb", onAccent: "#ffffff" };
const DARK = { accent: "#58a6ff", onAccent: "#0d1117" };

const ADD: NonNullable<ComposerBarState["add"]> = {
  menu: ADD_MENU_FIXTURES.tools,
  busy: false,
  disabled: false,
  selectedToolCount: 0,
};

/** A new chat with nothing typed, on a server that offers every audio flow. */
const plain: ComposerBarState = {
  placeholder: "Type a message...",
  canSend: false,
  replyPending: false,
  hasContent: false,
  canQueue: false,
  audioMode: { on: false, disabled: false },
  recording: { phase: "off", disabled: false },
  dictation: { phase: "off", disabled: false },
  add: ADD,
  files: [],
  modes: [],
  notices: [],
  colors: LIGHT,
};

const fixture = (state: Partial<ComposerBarState> = {}): ComposerBarState => ({
  ...plain,
  ...state,
});

const typed = { hasContent: true, canSend: true } as const;

const audioOn = (
  status: ComposerAudioStatus | { heldHesitation: string },
  more: Partial<ComposerBarState> = {},
) =>
  fixture({
    audioMode: { on: true, starting: false, status },
    ...more,
  });

const capturePhases = everyValue<ComposerCapturePhase>()(
  "off",
  "starting",
  "capturing",
  "finishing",
);

const dictationFixtures = Object.fromEntries(
  capturePhases.map((phase) => [
    `dictation-${phase}`,
    fixture({ dictation: { phase, disabled: false } }),
  ]),
);

const recordingFixtures = Object.fromEntries(
  capturePhases
    .filter((phase) => phase !== "off")
    .map((phase) => [
      `recording-${phase}`,
      fixture({
        recording: { phase, disabled: false },
        locked: {},
      }),
    ]),
);

const audioStatuses = everyValue<ComposerAudioStatus>()(
  "speaking",
  "listening",
  "thinking",
  "on",
);

const audioFixtures = Object.fromEntries(
  audioStatuses.map((status) => [
    `audio-${status}`,
    audioOn(status, {
      replyPending: status === "speaking" || status === "thinking",
    }),
  ]),
);

const queueWaits = everyValue<ComposerQueueWait>()(
  "reply",
  "decision",
  "tasks",
);

const queuedFixtures = Object.fromEntries(
  queueWaits.map((waitsFor) => [
    `queued-${waitsFor}`,
    fixture({
      replyPending: true,
      queued: {
        message: waitsFor === "tasks" ? "" : "And the second quarter?",
        attachedFiles: waitsFor === "tasks" ? [{}, {}] : [],
        waitsFor,
      },
    }),
  ]),
);

const sendLimits = everyValue<ComposerSendLimit>()("tokens", "size", "count");

const limitFixtures = Object.fromEntries(
  sendLimits.map((sendLimit) => [
    `limit-${sendLimit}`,
    fixture({
      ...typed,
      canSend: false,
      sendLimit,
      placeholder:
        sendLimit === "tokens"
          ? "Message exceeds token limit. Please reduce length or remove files."
          : "Remove a file to send",
    }),
  ]),
);

const webOnly = everyValue<ComposerWebOnly>()(
  "mentionPicker",
  "audioModeChoice",
  "runModeChoice",
  "editingMessage",
  "kitChips",
  "hostContext",
);

const webOnlyFixtures = Object.fromEntries(
  webOnly.map((reason) => [`webOnly-${reason}`, fixture({ webOnly: reason })]),
);

export const COMPOSER_BAR_FIXTURES: Record<string, ComposerBarState> = {
  empty: fixture(),
  typed: fixture(typed),
  noAudio: fixture({
    ...typed,
    audioMode: undefined,
    recording: undefined,
    dictation: undefined,
  }),
  noAdd: fixture({ add: undefined }),
  toolsOn: fixture({
    add: {
      ...ADD,
      menu: {
        ...ADD_MENU_FIXTURES.tools,
        selectedFacetIds: ["web_search", "image_generation"],
      },
      selectedToolCount: 2,
    },
  }),
  addMenuEverything: fixture({
    add: { ...ADD, menu: ADD_MENU_FIXTURES.everything },
  }),
  uploading: fixture({
    add: { ...ADD, busy: true },
    locked: { reason: "Uploading files…" },
  }),
  addDisabled: fixture({ add: { ...ADD, disabled: true } }),
  audioDisabled: fixture({ audioMode: { on: false, disabled: true } }),
  audioStarting: fixture({
    audioMode: { on: true, starting: true, status: "on" },
  }),
  audioHesitation: audioOn({ heldHesitation: "Uhm" }),
  ...audioFixtures,
  ...dictationFixtures,
  dictationDisabled: fixture({ dictation: { phase: "off", disabled: true } }),
  ...recordingFixtures,
  recordingDisabled: fixture({
    recording: { phase: "capturing", disabled: true },
    locked: {},
  }),
  streaming: fixture({ replyPending: true }),
  streamingWithDraft: fixture({
    ...typed,
    canSend: false,
    replyPending: true,
    canQueue: true,
  }),
  ...queuedFixtures,
  files: fixture({
    ...typed,
    files: [
      { id: "f-1", name: "Quarterly report.pdf", detail: "1.2 MB" },
      { id: "f-2", name: "Team photo.jpg", busy: true },
      {
        id: "f-3",
        name: "Interview.m4a",
        busy: true,
        detail: "Transcribing…",
        removeLabel: "Cancel transcription of Interview.m4a",
      },
      {
        id: "f-4",
        name: "Notes.docx",
        failed: true,
        detail: "The file could not be read.",
      },
    ],
  }),
  filesLocked: fixture({
    ...typed,
    locked: {},
    files: [{ id: "f-1", name: "Quarterly report.pdf", locked: true }],
  }),
  readOnlyMode: fixture({
    modes: [
      {
        id: "connectors.read-only",
        label: "Read only",
        icon: "lock",
        endLabel: "Allow changes again",
        onEnd: () => {},
      },
    ],
  }),
  modeLocked: fixture({
    modes: [
      {
        id: "outlook.scheduling",
        label: "Scheduling",
        icon: "calendar",
        endLabel: "End scheduling",
        onEnd: () => {},
        locked: true,
      },
    ],
  }),
  notices: fixture({
    notices: [
      {
        id: "compaction",
        tone: "info",
        text: "Compacting chat history…",
        busy: true,
      },
      {
        id: "budget",
        tone: "warning",
        text: "You have used 90% of this month's budget.",
        dismissible: true,
      },
      {
        id: "tokens",
        tone: "warning",
        text: "This chat is close to the model's limit.",
        actions: [{ id: "compact", label: "Compact chat history" }],
      },
      {
        id: "send-error",
        tone: "error",
        text: "The message could not be sent.",
        actions: [
          { id: "copy", label: "Copy error" },
          { id: "retry", label: "Retry" },
        ],
        dismissible: true,
      },
    ],
  }),
  // Three actions do not fit one line: the web composer shows it.
  noticeTooBusy: fixture({
    notices: [
      {
        id: "choice",
        tone: "info",
        text: "Choose one",
        actions: [
          { id: "a", label: "A" },
          { id: "b", label: "B" },
          { id: "c", label: "C" },
        ],
      },
    ],
  }),
  locked: fixture({ locked: { reason: "Compacting chat history…" } }),
  dark: fixture({ ...typed, colors: DARK }),
  hostAddContent: fixture({
    add: { ...ADD, menu: ADD_MENU_FIXTURES.hostContent },
  }),
  ...limitFixtures,
  ...webOnlyFixtures,
};

/** Each part of the state, so the matrix gains a fixture when one is added. */
export const COMPOSER_BAR_STATE_KEYS = everyValue<keyof ComposerBarState>()(
  "webOnly",
  "placeholder",
  "sendLimit",
  "locked",
  "canSend",
  "replyPending",
  "hasContent",
  "canQueue",
  "audioMode",
  "recording",
  "dictation",
  "add",
  "files",
  "modes",
  "notices",
  "queued",
  "colors",
);
