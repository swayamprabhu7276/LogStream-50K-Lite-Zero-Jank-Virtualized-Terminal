/**
 * Sticky Auto-Scroll Controller
 * -----------------------------
 * Distinguishes programmatic scrolling (auto-scroll, Jump to Latest,
 * Next/Prev Match navigation, viewport restoration) from manual user scrolling.
 */

const BOTTOM_TOLERANCE_PX = 16;

/**
 * @param {object} config
 * @param {HTMLElement} config.viewportEl
 * @param {(isSticky: boolean) => void} [config.onStickyChange]
 */
export function createAutoScroll({ viewportEl, onStickyChange }) {
  let isSticky = true;
  let programmaticDepth = 0;
  let lastTouchY = null;

  function isAtBottom() {
    const maxScroll = viewportEl.scrollHeight - viewportEl.clientHeight;
    if (maxScroll <= 0) return true;
    return viewportEl.scrollHeight - viewportEl.scrollTop - viewportEl.clientHeight <= BOTTOM_TOLERANCE_PX;
  }

  function setSticky(nextSticky) {
    if (isSticky === nextSticky) return;
    isSticky = nextSticky;
    if (onStickyChange) {
      onStickyChange(isSticky);
    }
  }

  /**
   * Executes a programmatic scroll without triggering user-scroll sticky disablement.
   * @param {number} targetTop
   * @param {'auto-scroll' | 'jump-to-latest' | 'search-nav' | 'restore'} [_reason]
   */
  function performProgrammaticScroll(targetTop, _reason = 'auto-scroll') {
    const maxTop = Math.max(0, viewportEl.scrollHeight - viewportEl.clientHeight);
    const clampedTop = Math.max(0, Math.min(targetTop, maxTop));

    programmaticDepth += 1;
    viewportEl.scrollTop = clampedTop;

    requestAnimationFrame(() => {
      programmaticDepth = Math.max(0, programmaticDepth - 1);
    });
  }

  function scrollToBottom(reason = 'auto-scroll') {
    const targetTop = Math.max(0, viewportEl.scrollHeight - viewportEl.clientHeight);
    performProgrammaticScroll(targetTop, reason);
  }

  function scrollToPosition(targetTop, reason = 'search-nav') {
    // Navigating to a specific match disables sticky auto-scroll so live logs don't yank the user away
    if (reason === 'search-nav') {
      setSticky(false);
    }
    performProgrammaticScroll(targetTop, reason);
  }

  function jumpToLatest() {
    setSticky(true);
    scrollToBottom('jump-to-latest');
  }

  function onContentUpdated() {
    if (isSticky) {
      scrollToBottom('auto-scroll');
    }
  }

  function handleScroll() {
    // Ignore scroll events caused by our own programmatic updates
    if (programmaticDepth > 0) {
      return;
    }

    const atBottom = isAtBottom();
    if (!atBottom && isSticky) {
      setSticky(false);
    } else if (atBottom && !isSticky) {
      setSticky(true);
    }
  }

  // Immediate intent detection when user scrolls upward with mouse wheel
  function handleWheel(event) {
    if (event.deltaY < 0 && isSticky) {
      setSticky(false);
    }
  }

  function handleKeyDown(event) {
    if (
      isSticky &&
      (event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === 'Home')
    ) {
      setSticky(false);
    }
  }

  function handleTouchStart(event) {
    if (event.touches && event.touches.length > 0) {
      lastTouchY = event.touches[0].clientY;
    }
  }

  function handleTouchMove(event) {
    if (lastTouchY === null || !event.touches || event.touches.length === 0) return;
    const currentY = event.touches[0].clientY;
    // Finger moving downward scrolls the viewport upward
    if (currentY - lastTouchY > 4 && isSticky) {
      setSticky(false);
    }
    lastTouchY = currentY;
  }

  viewportEl.addEventListener('scroll', handleScroll, { passive: true });
  viewportEl.addEventListener('wheel', handleWheel, { passive: true });
  viewportEl.addEventListener('keydown', handleKeyDown);
  viewportEl.addEventListener('touchstart', handleTouchStart, { passive: true });
  viewportEl.addEventListener('touchmove', handleTouchMove, { passive: true });

  function getState() {
    return {
      isSticky,
      atBottom: isAtBottom()
    };
  }

  function destroy() {
    viewportEl.removeEventListener('scroll', handleScroll);
    viewportEl.removeEventListener('wheel', handleWheel);
    viewportEl.removeEventListener('keydown', handleKeyDown);
    viewportEl.removeEventListener('touchstart', handleTouchStart);
    viewportEl.removeEventListener('touchmove', handleTouchMove);
  }

  return {
    isAtBottom,
    setSticky,
    scrollToBottom,
    scrollToPosition,
    jumpToLatest,
    onContentUpdated,
    getState,
    destroy
  };
}
