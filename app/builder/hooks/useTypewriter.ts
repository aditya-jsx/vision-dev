import { useEffect, useState } from "react";

// Reveals `target` a few characters per frame so streamed code appears to type itself.
// The step grows with the backlog, so it catches up within ~15 frames however fast text
// arrives. Starts over whenever `key` (the file path) changes.
export function useTypewriter(target: string, key: string) {
  const [state, setState] = useState({ key, shown: 0 });
  if (state.key !== key) setState({ key, shown: 0 });

  const shown = state.key === key ? state.shown : 0;

  useEffect(() => {
    if (shown >= target.length) return;
    const frame = requestAnimationFrame(() =>
      setState((s) => ({ ...s, shown: Math.min(target.length, s.shown + Math.max(2, Math.ceil((target.length - s.shown) / 15))) }))
    );
    return () => cancelAnimationFrame(frame);
  }, [shown, target.length]);

  return target.slice(0, shown);
}
