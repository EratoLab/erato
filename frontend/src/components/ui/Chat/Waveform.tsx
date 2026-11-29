import clsx from "clsx";

export const DEFAULT_WAVEFORM_BAR_COUNT = 5;
export const DEFAULT_WAVEFORM_MAX_BAR_HEIGHT_PX = 14;

// Symmetric, gently peaked pattern shown in idle (resting) state. Values
// flow through the same `max(v, 2) * 2` scale + 14px clamp as live bars,
// so these map to {6px, 10px, 14px, 10px, 6px}.
export const AUDIO_MODE_STATIC_BAR_PATTERN: readonly number[] = [3, 5, 7, 5, 3];

/** `Waveform`'s default bars in pixels: `w-0.5` wide, `gap-0.5` apart, in `h-5`. */
const BAR_WIDTH_PX = 2;
const BAR_GAP_PX = 2;
const BOX_PX = 20;

interface WaveformProps {
  /**
   * Final per-bar heights in pixels. Indexes beyond `heights.length` fall
   * back to a 2px minimum so the component is safe against short arrays.
   * Callers that have raw audio levels should use
   * `audioLevelsToBarHeights` (or `audioLevelToBarHeightPx`) to convert.
   */
  heights: readonly number[];
  /** Number of bars to render. Defaults to 5 to match the audio hooks. */
  barCount?: number;
  /** Tailwind class for the container's vertical box (e.g. "h-5"). */
  containerHeightClassName?: string;
  /** Tailwind class for individual bar width (e.g. "w-0.5"). */
  barWidthClassName?: string;
  /** Tailwind class for the gap between bars (e.g. "gap-0.5"). */
  gapClassName?: string;
  /** When true, bars animate height transitions for live audio levels. */
  animated?: boolean;
  className?: string;
  /** Forwarded data-testid for tests/Storybook. */
  testId?: string;
}

/**
 * Maps a single raw audio-level value (the `[2, ~16]` range emitted by the
 * audio hooks' analyser) to a clamped pixel height. Lives next to
 * `Waveform` so audio-aware consumers don't have to reinvent the math, but
 * stays separate so `Waveform` itself remains a pure visual primitive.
 */
export function audioLevelToBarHeightPx(
  value: number,
  maxHeightPx = DEFAULT_WAVEFORM_MAX_BAR_HEIGHT_PX,
): number {
  return Math.min(Math.max(value, 2) * 2, maxHeightPx);
}

export function audioLevelsToBarHeights(
  values: readonly number[],
  maxHeightPx = DEFAULT_WAVEFORM_MAX_BAR_HEIGHT_PX,
): number[] {
  return values.map((value) => audioLevelToBarHeightPx(value, maxHeightPx));
}

/**
 * Pure visual primitive: renders N rounded bars at the heights given. Has
 * no audio knowledge — feed it any pre-computed pixel array. Used by
 * `WaveformButton` for live audio levels and by the audio-mode button for
 * its static resting pattern.
 */
export function Waveform({
  heights,
  barCount = DEFAULT_WAVEFORM_BAR_COUNT,
  containerHeightClassName = "h-5",
  barWidthClassName = "w-0.5",
  gapClassName = "gap-0.5",
  animated = false,
  className,
  testId,
}: WaveformProps) {
  return (
    <span
      data-testid={testId}
      className={clsx(
        "flex items-center justify-center",
        containerHeightClassName,
        gapClassName,
        className,
      )}
    >
      {Array.from({ length: barCount }).map((_, barIndex) => {
        const heightPx = heights[barIndex] ?? 2;
        return (
          <span
            key={barIndex}
            className={clsx(
              "rounded-full bg-current",
              barWidthClassName,
              animated &&
                "motion-safe:transition-[height] motion-safe:duration-75",
            )}
            style={{ height: `${heightPx}px` }}
          />
        );
      })}
    </span>
  );
}

/**
 * The audio-mode button's resting waveform as an SVG, at `Waveform`'s
 * default geometry: the picture a host app's bar takes.
 */
export function AudioModeGlyph({ className }: { className?: string }) {
  const heights = audioLevelsToBarHeights(AUDIO_MODE_STATIC_BAR_PATTERN);
  const pitch = BAR_WIDTH_PX + BAR_GAP_PX;
  const left = (BOX_PX - (heights.length * pitch - BAR_GAP_PX)) / 2;
  return (
    <svg
      viewBox={`0 0 ${BOX_PX} ${BOX_PX}`}
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      {heights.map((height, index) => (
        <rect
          key={index}
          x={left + index * pitch}
          y={(BOX_PX - height) / 2}
          width={BAR_WIDTH_PX}
          height={height}
          rx={BAR_WIDTH_PX / 2}
        />
      ))}
    </svg>
  );
}
