import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

/** Lazy routes, query results and message history can mount after navigation. */
export function ScrollToTarget() {
  const location = useLocation();
  useEffect(() => {
    if (!location.hash) return;
    let id: string;
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {
      return;
    }
    let frame = 0;
    let finishFrame = 0;
    let focused: HTMLElement | null = null;
    let addedTabIndex = false;
    const observer = new MutationObserver(locate);
    function locate() {
      if (frame || finishFrame) return;
      const target = document.getElementById(id);
      if (!target || target === focused) return;
      for (
        let parent = target.parentElement;
        parent;
        parent = parent.parentElement
      )
        if (parent instanceof HTMLDetailsElement) parent.open = true;
      frame = requestAnimationFrame(() => {
        frame = 0;
        finishFrame = requestAnimationFrame(() => {
          finishFrame = 0;
          if (!target.isConnected || !target.getClientRects().length) return;
          focused?.classList.remove('navigation-target');
          if (addedTabIndex) focused?.removeAttribute('tabindex');
          focused = target;
          addedTabIndex = !target.hasAttribute('tabindex');
          if (addedTabIndex) target.setAttribute('tabindex', '-1');
          target.focus({ preventScroll: true });
          target.scrollIntoView({ block: 'start', inline: 'nearest' });
          target.classList.add('navigation-target');
        });
      });
    }
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    locate();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(finishFrame);
      focused?.classList.remove('navigation-target');
      if (addedTabIndex) focused?.removeAttribute('tabindex');
    };
  }, [location.key, location.pathname, location.search, location.hash]);
  return null;
}
