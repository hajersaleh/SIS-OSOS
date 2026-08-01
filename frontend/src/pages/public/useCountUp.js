import { useEffect, useRef, useState } from 'react';

/**
 * Animates a number counting up from 0 to `value` once the returned ref
 * enters the viewport. No animation-library dependency — a small
 * IntersectionObserver + requestAnimationFrame loop is enough for this one
 * effect and keeps the portal dependency-free.
 */
export default function useCountUp(value, { duration = 1400 } = {}) {
  const [display, setDisplay] = useState(0);
  const ref = useRef(null);
  const started = useRef(false);

  useEffect(() => {
    const node = ref.current;
    if (!node || value == null) return undefined;

    const prefersReduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0].isIntersecting || started.current) return;
        started.current = true;
        if (prefersReduced) {
          setDisplay(value);
          return;
        }
        const start = performance.now();
        function tick(now) {
          const progress = Math.min((now - start) / duration, 1);
          const eased = 1 - (1 - progress) ** 3;
          setDisplay(Math.round(eased * value));
          if (progress < 1) requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [value, duration]);

  return [ref, display];
}
