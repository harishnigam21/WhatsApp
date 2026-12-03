const bottomMargin = 96;

export function observeHistoryPagination(
  root: HTMLElement,
  target: HTMLElement,
  progress: { scrollTop: number; underfillUsed: boolean },
  load: () => void,
) {
  let visible = false;
  let requested = false;
  let active = true;
  let scrolledDown = false;
  let previousScrollTop = root.scrollTop;
  const check = () => {
    if (!active || !visible || requested || root.clientHeight <= 0) return;
    const remaining = root.scrollHeight - root.clientHeight - root.scrollTop;
    const underfilled = root.scrollHeight <= root.clientHeight;
    if (underfilled) {
      if (progress.underfillUsed) return;
      progress.underfillUsed = true;
    } else if (!scrolledDown || remaining > bottomMargin || root.scrollTop <= progress.scrollTop) {
      return;
    }
    requested = true;
    progress.scrollTop = root.scrollTop;
    load();
  };
  const onScroll = () => {
    if (root.scrollTop > previousScrollTop) scrolledDown = true;
    previousScrollTop = root.scrollTop;
    check();
  };
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    check();
  }, { root, rootMargin: `0px 0px ${bottomMargin}px 0px` });
  root.addEventListener("scroll", onScroll, { passive: true });
  observer.observe(target);
  return () => {
    active = false;
    observer.disconnect();
    root.removeEventListener("scroll", onScroll);
  };
}
