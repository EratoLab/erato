/* eslint-disable lingui/no-unlocalized-strings -- fixture data standing in for what the page holds */
import { ADD_MENU_FIXTURES } from "@/lib/shell/menus/__fixtures__/addMenu.fixtures";
import { everyValue } from "@/utils/everyValue";

import type { ComposerCapturePhase } from "../composerControls";
import type {
  ComposerAudioStatus,
  ComposerQueueWait,
  ComposerSendLimit,
} from "../composerTexts";
import type {
  ComposerBarState,
  ComposerFileChip,
  ComposerWebOnly,
} from "../describeComposerBar";
import type { ShellComposerColors } from "@/lib/shell/contract/composerBar";

/** The theme's colours, for each appearance. */
const COLORS = {
  light: { accent: "#1f6feb", onAccent: "#ffffff" },
  dark: { accent: "#58a6ff", onAccent: "#0d1117" },
} satisfies Record<string, ShellComposerColors>;

const ADD: NonNullable<ComposerBarState["add"]> = {
  menu: ADD_MENU_FIXTURES.tools,
  busy: false,
  disabled: false,
};

const noop = () => {};

/** A new chat with nothing typed, on a server that offers every audio flow. */
const plain: ComposerBarState = {
  placeholder: "Type a message...",
  canSend: false,
  replyPending: false,
  hasContent: false,
  canQueue: false,
  audioMode: { on: false, disabled: false },
  recording: { phase: "off", disabled: false },
  microphone: "off",
  dictation: true,
  dictationDisabled: false,
  add: ADD,
  files: [],
  mentions: [],
  modes: [],
  notices: [],
  colors: COLORS.light,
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
    audioMode: { on: true, muted: status === "muted", starting: false, status },
    microphone: status === "listening" ? "capturing" : "off",
    muteDrawn: true,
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
    fixture({ microphone: phase }),
  ]),
);

const recordingFixtures = Object.fromEntries(
  capturePhases
    .filter((phase) => phase !== "off")
    .map((phase) => [
      `recording-${phase}`,
      fixture({ recording: { phase, disabled: false }, locked: {} }),
    ]),
);

const audioStatuses = everyValue<ComposerAudioStatus>()(
  "speaking",
  "listening",
  "thinking",
  "muted",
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
  "audioModeChoice",
  "runModeChoice",
  "editingMessage",
  "kitChips",
  "hostContext",
  "dialog",
  "errorReport",
);

const webOnlyFixtures = Object.fromEntries(
  webOnly.map((reason) => [`webOnly-${reason}`, fixture({ webOnly: reason })]),
);

/** A recording as the composer stages it, in the phase its server reports. */
const recording = (
  id: string,
  status: "transcribing" | "failed",
  more: Pick<ComposerFileChip, "retryable" | "retrying"> = {},
): ComposerFileChip => ({
  id,
  filename: `recording-${id}.webm`,
  iconId: "MediaVideo",
  audio_transcription: {
    status,
    recorded_duration_ms: 42_000,
    ...(status === "failed"
      ? { error: "The transcription service did not answer." }
      : {}),
  },
  ...more,
});

export const COMPOSER_BAR_FIXTURES = {
  empty: fixture(),
  // An empty chat with the composer in the middle, and a conversation's at
  // the foot, on a 393 by 852 phone.
  slotCentered: fixture({ slot: { x: 16, y: 412, width: 361, height: 58 } }),
  slotAtFoot: fixture({ slot: { x: 16, y: 742, width: 361, height: 58 } }),
  typed: fixture(typed),
  "typed-dark": fixture({ ...typed, colors: COLORS.dark }),
  noAudio: fixture({
    ...typed,
    audioMode: undefined,
    recording: undefined,
    dictation: false,
  }),
  // Dictation is off, but the recorder conversational audio shares still
  // finishes what it heard after audio mode ended.
  audioEndingWithoutDictation: fixture({
    dictation: false,
    microphone: "finishing",
  }),
  noAdd: fixture({ add: undefined }),
  toolsOn: fixture({
    add: {
      ...ADD,
      menu: {
        ...ADD_MENU_FIXTURES.tools,
        selectedFacetIds: ["web_search", "image_generation"],
      },
    },
  }),
  addMenuEverything: fixture({
    add: { ...ADD, menu: ADD_MENU_FIXTURES.everything },
  }),
  addMenuEmpty: fixture({
    add: {
      ...ADD,
      menu: { ...ADD_MENU_FIXTURES.noTools, fileSources: [] },
    },
  }),
  uploading: fixture({
    add: { ...ADD, busy: true },
    locked: { reason: "Uploading files…" },
  }),
  addDisabled: fixture({ add: { ...ADD, disabled: true } }),
  audioDisabled: fixture({ audioMode: { on: false, disabled: true } }),
  // Both modes on, in an app's bar of composerBar 3: a tap asks which.
  audioChoice: fixture({
    audioMode: { on: false, disabled: false, choice: true },
  }),
  audioStarting: fixture({
    audioMode: { on: true, muted: false, starting: true, status: "on" },
    microphone: "starting",
    muteDrawn: true,
  }),
  // An app's bar of composerBar 1, which draws no mute: the page's composer
  // stays for the conversation.
  audioWithoutMute: audioOn("listening", { muteDrawn: false }),
  audioHesitation: audioOn({ heldHesitation: "Uhm" }),
  ...audioFixtures,
  // Audio mode on, a file staged and the reply coming: mute, end and stop,
  // the mute in queue's place.
  audioWithStagedFile: audioOn("thinking", {
    replyPending: true,
    hasContent: true,
    canQueue: true,
  }),
  ...dictationFixtures,
  dictationDisabled: fixture({ dictationDisabled: true }),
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
  queuedLong: fixture({
    replyPending: true,
    queued: {
      message: `${"A long first line of a queued message. ".repeat(40)}\nAnd a second line.`,
      attachedFiles: [],
      waitsFor: "reply",
    },
  }),
  files: fixture({
    ...typed,
    files: [
      { id: "f-1", filename: "Quarterly report.pdf", iconId: "Page" },
      recording("f-2", "transcribing"),
      recording("f-3", "failed", { retryable: true }),
    ],
  }),
  retryingTranscription: fixture({
    files: [recording("f-3", "failed", { retryable: true, retrying: true })],
  }),
  filesLocked: fixture({
    ...typed,
    locked: {},
    files: [
      {
        id: "f-1",
        filename: "Quarterly report.pdf",
        iconId: "Page",
        locked: true,
      },
    ],
  }),
  // Two assistants picked from the "@" list: a chip each, before the files.
  mentioned: fixture({
    mentions: [
      { id: "assistant-research", name: "Research Helper" },
      { id: "assistant-legal", name: "Contract Review" },
    ],
    files: [{ id: "f-1", filename: "Quarterly report.pdf", iconId: "Page" }],
  }),
  readOnlyMode: fixture({
    modes: [
      {
        id: "connectors.read-only",
        label: "Read only",
        icon: "lock",
        endLabel: "Allow changes again",
        onEnd: noop,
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
        onEnd: noop,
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
        id: "file-error",
        tone: "error",
        text: "The file could not be uploaded.",
        onDismiss: noop,
      },
      {
        id: "thread",
        tone: "warning",
        text: "Reading the email thread",
        progressLabel: "3 of 12",
        actions: [{ id: "stop", label: "Stop", onSelect: noop }],
      },
      {
        id: "send-error",
        tone: "error",
        text: "The message could not be sent.",
        actions: [
          { id: "copy", label: "Copy error", onSelect: noop },
          { id: "retry", label: "Retry", onSelect: noop },
        ],
        onDismiss: noop,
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
        actions: ["a", "b", "c"].map((id) => ({
          id,
          label: id,
          onSelect: noop,
        })),
      },
    ],
  }),
  // More files than one bar shows: the web composer shows them.
  manyFiles: fixture({
    files: Array.from({ length: 51 }, (_, index) => ({
      id: `f-${index}`,
      filename: `Scan ${index + 1}.pdf`,
      iconId: "Page",
    })),
  }),
  locked: fixture({ locked: { reason: "Compacting chat history…" } }),
  hostAddContent: fixture({
    add: { ...ADD, menu: ADD_MENU_FIXTURES.hostContent },
  }),
  ...limitFixtures,
  ...webOnlyFixtures,
} satisfies Record<string, ComposerBarState>;

/** Each part of the state, so the matrix gains a fixture when one is added. */
export const COMPOSER_BAR_STATE_KEYS = everyValue<keyof ComposerBarState>()(
  "webOnly",
  "muteDrawn",
  "placeholder",
  "sendLimit",
  "locked",
  "canSend",
  "replyPending",
  "hasContent",
  "canQueue",
  "audioMode",
  "recording",
  "microphone",
  "dictation",
  "dictationDisabled",
  "add",
  "files",
  "mentions",
  "modes",
  "notices",
  "queued",
  "colors",
  "slot",
);
