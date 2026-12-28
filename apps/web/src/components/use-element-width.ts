import { useEffect, useState } from "react";

/** Rendered width when the element can't be measured (e.g. jsdom in tests). */
const FALLBACK_WIDTH = 340;

/**
 * The element's content width in CSS px, kept current by a ResizeObserver, so
 * an svg laid out in real pixels never scales its text or markers. Falls back
 * to a fixed width where ResizeObserver doesn't exist. `ref` is a callback,
 * so an element that appears after the first render is still measured.
 */
export function useElementWidth(): [
  ref: (element: HTMLDivElement | null) => void,
  width: number,
] {
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    const update = () => setWidth(el.clientWidth || FALLBACK_WIDTH);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [el]);
  return [ref, width];
}
