import { useEffect, useState } from "react";

import { ScrollingWaveform } from "../components/ui/Chat/ScrollingWaveform";

import type { Meta, StoryObj } from "@storybook/react";

/** Speech-like levels: words with short gaps, and a longer pause now and then. */
function useSpeechLikeBars(): number[] {
  const [bars, setBars] = useState<number[]>([2, 2, 2, 2, 2]);
  useEffect(() => {
    let tick = 0;
    const id = window.setInterval(() => {
      tick += 1;
      const pause = Math.sin(tick / 37) > 0.75;
      const word = Math.abs(Math.sin(tick / 4));
      const level = pause
        ? 0
        : word * (0.5 + 0.5 * Math.abs(Math.sin(tick / 11)));
      setBars(Array.from({ length: 5 }, () => 2 + Math.round(level * 14)));
    }, 33);
    return () => window.clearInterval(id);
  }, []);
  return bars;
}

const meta: Meta<typeof ScrollingWaveform> = {
  title: "UI/ChatInput/ScrollingWaveform",
  component: ScrollingWaveform,
  parameters: {
    layout: "padded",
    docs: {
      description: {
        component:
          "What the microphone picks up while dictating: bars enter at the right and move left through the composer, beside a still stop button.",
      },
    },
  },
};

export default meta;
type Story = StoryObj<typeof meta>;

function SpeakingComposer() {
  const bars = useSpeechLikeBars();
  return (
    <div className="max-w-2xl rounded-2xl border border-theme-border bg-theme-bg-primary p-3">
      <div className="pb-2 text-theme-fg-primary">
        Text typed before dictating stays here
      </div>
      <div className="flex items-center gap-2">
        <span className="size-9 rounded-full border border-theme-border" />
        <div className="flex min-w-24 flex-1 items-center px-2">
          <ScrollingWaveform bars={bars} className="text-theme-fg-secondary" />
        </div>
        <span className="size-9 rounded-full border border-theme-border" />
      </div>
    </div>
  );
}

export const Speaking: Story = {
  render: () => <SpeakingComposer />,
};
