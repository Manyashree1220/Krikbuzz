import { useEffect, useState, type RefObject } from "react";

/** True once the element has scrolled above the top of the viewport. */
export function useScrolledPast(ref: RefObject<HTMLElement | null>): boolean {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry) return;
      // A hidden element (display: none) reports a zero rect and must not count as scrolled past.
      const hidden = entry.boundingClientRect.height === 0;
      setPast(!hidden && !entry.isIntersecting && entry.boundingClientRect.bottom <= 0);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return past;
}
