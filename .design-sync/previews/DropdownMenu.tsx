import * as React from 'react';
import * as S from "@ds-stories/frontend/src/stories/ui/DropdownMenu.stories";
import * as S2 from "@ds-stories/frontend/src/stories/ui/DropdownMenu.test.stories";

function compose(S: any, key: string) {
  const meta: any = S.default ?? {};
  const st: any = S[key];
  const args: any = { ...(meta.args ?? {}), ...(st && st.args ? st.args : {}) };
  // Storybook resolves argTypes.mapping (control value -> real arg) before
  // rendering; mirror that so mapped args don't render raw.
  const at: any = { ...(meta.argTypes ?? {}), ...(st && st.argTypes ? st.argTypes : {}) };
  for (const k of Object.keys(args)) {
    const m = at[k] && at[k].mapping;
    if (m && typeof m === 'object' && args[k] in m) args[k] = m[args[k]];
  }
  const title: string = typeof meta.title === 'string' ? meta.title : '';
  const ctx: any = {
    args, name: key, title, kind: title, id: '', componentId: '',
    globals: {}, viewMode: 'story',
    parameters: (st && st.parameters) ?? meta.parameters ?? {},
  };
  let render: (() => any) | null = null;
  if (st && typeof st.render === 'function') render = () => st.render(args, ctx);
  else if (typeof st === 'function') render = () => st(args, ctx);
  else if (typeof meta.render === 'function') render = () => meta.render(args, ctx);
  else {
    const C = (st && st.component) || meta.component;
    if (C) render = () => React.createElement(C, args);
  }
  if (!render) return () => null;
  // [].concat: a single function is legal CSF decorator shorthand. A
  // decorator returning undefined (stubbed addon) falls through to the inner
  // render — otherwise one unrecognized addon blanks the cell silently.
  const decorators: any[] = ([] as any[]).concat((st && st.decorators) ?? []).concat(meta.decorators ?? []);
  return decorators.reduce((inner: any, dec: any) => () => {
    const out = dec(inner, ctx);
    return out === undefined ? inner() : out;
  }, render);
}

// Storybook's play() functions drive these stories into their final state
// (menu opened by clicking "Open menu"; or closed again with focus left on the
// trigger). Static previews don't run play(), so replay the end state here by
// clicking/focusing the real trigger after mount - the component itself is
// unchanged, this only reproduces what the story's interaction leaves on screen.
function withPlay(Inner: any, mode: 'open' | 'focus') {
  return function Played() {
    const ref = React.useRef<HTMLDivElement>(null);
    React.useEffect(() => {
      const t = setTimeout(() => {
        const btn = ref.current?.ownerDocument.querySelector<HTMLButtonElement>('button[aria-label="Open menu"]');
        if (!btn) return;
        btn.focus();
        if (mode === 'open') {
          // userEvent.click is a pointer click (detail 1); a bare el.click()
          // reads as keyboard activation and highlights the first item.
          const o = { bubbles: true, cancelable: true, view: window, detail: 1, button: 0 };
          btn.dispatchEvent(new PointerEvent('pointerdown', { ...o, pointerType: 'mouse' }));
          btn.dispatchEvent(new MouseEvent('mousedown', o));
          btn.dispatchEvent(new PointerEvent('pointerup', { ...o, pointerType: 'mouse' }));
          btn.dispatchEvent(new MouseEvent('mouseup', o));
          btn.dispatchEvent(new MouseEvent('click', o));
        }
      }, 50);
      return () => clearTimeout(t);
    }, []);
    return <div ref={ref} style={{ display: 'contents' }}><Inner /></div>;
  };
}

export const Default = /* Default */ withPlay(compose(S, "Default"), 'open');
export const LeftAligned = /* Left Aligned */ compose(S, "LeftAligned");
export const DividerWithoutLabel = /* Divider Without Label */ withPlay(compose(S, "DividerWithoutLabel"), 'open');
export const WithDisabledItem = /* With Disabled Item */ compose(S, "WithDisabledItem");
export const AccessibilityTest = /* Accessibility Test */ withPlay(compose(S2, "AccessibilityTest"), 'open');
export const InteractionTest = /* Interaction Test */ withPlay(compose(S2, "InteractionTest"), 'focus');
export const DisabledItemTest = /* Disabled Item Test */ withPlay(compose(S2, "DisabledItemTest"), 'open');
export const KeyboardNavigationTest = /* Keyboard Navigation Test */ withPlay(compose(S2, "KeyboardNavigationTest"), 'focus');
