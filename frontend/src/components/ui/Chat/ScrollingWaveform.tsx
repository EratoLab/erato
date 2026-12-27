import clsx from "clsx";
import { useEffect, useRef } from "react";

/** The audio hooks' level bars run from 2 (silence) to 16 (loud). */
const LEVEL_MIN = 2;
const LEVEL_MAX = 16;

/** A new bar enters at the right this often. */
const SAMPLE_INTERVAL_MS = 50;
const BAR_WIDTH_PX = 2;
const BAR_GAP_PX = 2;
const BAR_PITCH_PX = BAR_WIDTH_PX + BAR_GAP_PX;
const MIN_BAR_HEIGHT_PX = 2;

/** The loudest of the hook's bars, as 0 (silence) to 1. */
export function barsToLevel(bars: readonly number[]): number {
  const loudest = bars.reduce((max, value) => Math.max(max, value), LEVEL_MIN);
  return Math.min(1, (loudest - LEVEL_MIN) / (LEVEL_MAX - LEVEL_MIN));
}

interface ScrollingWaveformProps {
  /** The audio hook's live level bars; only the loudest is used. */
  bars: readonly number[];
  className?: string;
  testId?: string;
}

/**
 * The sound the microphone picks up, as bars that enter at the right and
 * move to the left. Before any sound a row of dots shows where it will run.
 * Drawn on a canvas: the bars move every frame, and React re-renders only
 * when the level changes.
 */
export function ScrollingWaveform({
  bars,
  className,
  testId,
}: ScrollingWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const levelRef = useRef(0);

  useEffect(() => {
    levelRef.current = barsToLevel(bars);
  }, [bars]);

  useEffect(() => {
    const canvas = canvasRef.current;
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a context type
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const history: number[] = [];
    let widthPx = 0;
    let heightPx = 0;
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a CSS colour
    let color = "currentColor";
    let lastSampleAt = window.performance.now();
    let frame = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      widthPx = rect.width;
      heightPx = rect.height;
      canvas.width = Math.round(rect.width * ratio);
      canvas.height = Math.round(rect.height * ratio);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      color = window.getComputedStyle(canvas).color;
    };

    const draw = (now: number) => {
      const capacity = Math.ceil(widthPx / BAR_PITCH_PX) + 2;
      // Back from a hidden tab: fill no more than the row holds.
      if (now - lastSampleAt > capacity * SAMPLE_INTERVAL_MS)
        lastSampleAt = now - capacity * SAMPLE_INTERVAL_MS;
      while (now - lastSampleAt >= SAMPLE_INTERVAL_MS) {
        history.push(levelRef.current);
        lastSampleAt += SAMPLE_INTERVAL_MS;
      }
      if (history.length > capacity)
        history.splice(0, history.length - capacity);

      // Between two samples the whole row slides left by the time passed,
      // so it moves smoothly instead of in steps.
      const shift = ((now - lastSampleAt) / SAMPLE_INTERVAL_MS) * BAR_PITCH_PX;
      context.clearRect(0, 0, widthPx, heightPx);
      context.fillStyle = color;
      const middle = heightPx / 2;
      for (let slot = 0; slot < capacity; slot++) {
        const level = history[history.length - 1 - slot] ?? 0;
        const x = widthPx - BAR_WIDTH_PX - slot * BAR_PITCH_PX - shift;
        if (x < -BAR_WIDTH_PX) break;
        const barHeight = Math.max(MIN_BAR_HEIGHT_PX, level * heightPx);
        context.beginPath();
        context.roundRect(
          x,
          middle - barHeight / 2,
          BAR_WIDTH_PX,
          barHeight,
          BAR_WIDTH_PX / 2,
        );
        context.fill();
      }
      frame = window.requestAnimationFrame(draw);
    };

    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    frame = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-testid={testId}
      className={clsx("block h-6 w-full min-w-0", className)}
    />
  );
}
