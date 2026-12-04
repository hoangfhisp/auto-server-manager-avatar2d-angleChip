/**
 * useSharedClock Hook (Frontend Hooks Layer)
 * Single shared timer across all AccountCard countdowns, automatically paused when tab is hidden.
 */
(() => {
  const subscribers = new Set();
  let sharedNow = Date.now();
  let timerId = null;
  let visibilityBound = false;

  function tick() {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      return;
    }
    sharedNow = Date.now();
    subscribers.forEach((notify) => {
      try { notify(sharedNow); } catch (_) {}
    });
  }

  function handleVisibilityChange() {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && subscribers.size > 0) {
      tick();
    }
  }

  function ensureStarted(intervalMs) {
    if (!timerId && subscribers.size > 0) {
      sharedNow = Date.now();
      timerId = setInterval(tick, intervalMs);
    }
    if (!visibilityBound && typeof document !== 'undefined') {
      visibilityBound = true;
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
  }

  function maybeStop() {
    if (subscribers.size === 0 && timerId) {
      clearInterval(timerId);
      timerId = null;
    }
  }

  window.useSharedClock = function useSharedClock(enabled = true, intervalMs = 1000) {
    const [now, setNow] = React.useState(() => sharedNow);

    React.useEffect(() => {
      if (!enabled) return undefined;
      subscribers.add(setNow);
      ensureStarted(intervalMs);
      setNow(sharedNow);
      return () => {
        subscribers.delete(setNow);
        maybeStop();
      };
    }, [enabled, intervalMs]);

    return enabled ? now : sharedNow;
  };
})();
