import { useEffect, useRef } from "react";

export function useArrival(active: boolean, attempt = 0) {
  const target = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const node = target.current;
    if (!active || !node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "nearest", behavior: "instant" });
    node.dataset.hoardArrived = "";
    const timer = window.setTimeout(() => delete node.dataset.hoardArrived, 4000);
    return () => {
      window.clearTimeout(timer);
      delete node.dataset.hoardArrived;
    };
  }, [active, attempt]);
  return target;
}
