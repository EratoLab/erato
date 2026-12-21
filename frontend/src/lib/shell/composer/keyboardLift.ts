/* eslint-disable lingui/no-unlocalized-strings -- CSS names */
import { createValueStore } from "@/utils/chat/valueStore";

/** The system keyboard's curve, as the contract gives it in CSS. */
export const KEYBOARD_CURVE = "cubic-bezier(0.38, 0.7, 0.125, 1)";

export interface KeyboardMove {
  /** CSS pixels of the page's viewport the keyboard covers once it stops. */
  overlap: number;
  /** Seconds the move takes; 0 for none. */
  duration: number;
}

/** What the app said last of its keyboard (`composerBar.keyboard`, version 5). */
export const appKeyboard = createValueStore<KeyboardMove>({
  overlap: 0,
  duration: 0,
});

/**
 * How far the bar stands above its slot once the keyboard stops: the app keeps
 * it 8 points above the keyboard where that is above the slot.
 */
export function barLift(
  slotBottom: number,
  viewportHeight: number,
  overlap: number,
): number {
  if (overlap <= 0) return 0;
  return Math.max(0, Math.round(slotBottom - (viewportHeight - overlap - 8)));
}

export interface KeyboardLift {
  lift: number;
  duration: number;
}

/**
 * Moves with the lift: `before` reads the page as it is, `after` runs once the
 * new lift is in the stylesheet.
 */
export interface LiftFollower {
  before: () => void;
  after: (lift: KeyboardLift, previous: number) => void;
}

const followers = new Set<LiftFollower>();
let current: KeyboardLift = { lift: 0, duration: 0 };
let settle: ReturnType<typeof setTimeout> | undefined;

export const currentKeyboardLift = (): KeyboardLift => current;

/** Follows every change of the lift until the returned function is called. */
export function followKeyboardLift(follower: LiftFollower): () => void {
  followers.add(follower);
  return () => followers.delete(follower);
}

/**
 * Lifts what stands with the composer by `lift` (`--chat-keyboard-lift`), in
 * the keyboard's time. `data-keyboard-lift` stays on the root until a move
 * back to 0 has ended, so the lifted parts slide back rather than jump.
 */
export function setKeyboardLift(next: KeyboardLift): void {
  if (next.lift === current.lift) return;
  const previous = current.lift;
  followers.forEach((follower) => follower.before());
  current = next;
  const root = document.documentElement;
  clearTimeout(settle);
  root.style.setProperty("--chat-keyboard-lift", `${next.lift}px`);
  root.style.setProperty("--chat-keyboard-lift-duration", `${next.duration}s`);
  root.dataset.keyboardLift = "";
  if (next.lift === 0) {
    settle = setTimeout(() => {
      if (current.lift !== 0) return;
      delete root.dataset.keyboardLift;
      root.style.removeProperty("--chat-keyboard-lift");
      root.style.removeProperty("--chat-keyboard-lift-duration");
    }, next.duration * 1000);
  }
  followers.forEach((follower) => follower.after(next, previous));
}
