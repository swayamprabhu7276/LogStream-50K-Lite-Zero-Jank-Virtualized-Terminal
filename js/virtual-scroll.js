/**
 * Manual Windowed Virtualization Engine
 * -------------------------------------
 * Strategy: Fixed Pool of Reusable DOM Rows (Approach A).
 * - Maintains a JS pool of reusable `.log-row` elements (never exceeding MAX_RENDERED_ROWS = 60).
 * - Only the currently needed slice (<= 60 rows) is attached to the DOM.
 * - Uses `requestAnimationFrame` coalescing, GPU `translate3d`, and `ResizeObserver`.
 * - Safely renders log text via `textContent` and `DocumentFragment` (zero `innerHTML`).
 */

import { formatDisplayTime } from './utils.js';

export const ROW_HEIGHT = 28;
export const MAX_RENDERED_ROWS = 60;
const DEFAULT_OVERSCAN = 4;

/**
 * Pure range calculation with strict 60-row cap enforcement.
 * @param {number} scrollTop
 * @param {number} viewportHeight
 * @param {number} rowHeight
 * @param {number} totalCount
 * @param {number} [overscan=DEFAULT_OVERSCAN]
 * @returns {{ start: number, end: number, offset: number }}
 */
export function getVisibleRange(
  scrollTop,
  viewportHeight,
  rowHeight,
  totalCount,
  overscan = DEFAULT_OVERSCAN
) {
  if (totalCount <= 0 || viewportHeight <= 0 || rowHeight <= 0) {
    return { start: 0, end: 0, offset: 0 };
  }

  const maxVisibleRows = Math.ceil(viewportHeight / rowHeight);
  // Dynamically budget overscan so visible + overscan never exceeds MAX_RENDERED_ROWS
  const maxOverscanBudget = Math.max(0, Math.floor((MAX_RENDERED_ROWS - maxVisibleRows) / 2));
  const safeOverscan = Math.min(overscan, maxOverscanBudget);

  const rawStart = Math.floor(scrollTop / rowHeight) - safeOverscan;
  const start = Math.max(0, Math.min(rawStart, Math.max(0, totalCount - 1)));

  const desiredCount = Math.min(MAX_RENDERED_ROWS, maxVisibleRows + safeOverscan * 2);
  const end = Math.min(totalCount, start + desiredCount);

  // Final hard clamp guarantee
  const clampedEnd = Math.min(end, start + MAX_RENDERED_ROWS);

  return {
    start,
    end: clampedEnd,
    offset: start * rowHeight
  };
}

/**
 * Creates a reusable `.log-row` DOM element with pre-wired child spans.
 * @returns {HTMLDivElement & { _refs: object }}
 */
function createRowElement() {
  const row = document.createElement('div');
  row.className = 'log-row';
  row.setAttribute('role', 'row');

  const idxSpan = document.createElement('span');
  idxSpan.className = 'log-col-idx';

  const timeSpan = document.createElement('span');
  timeSpan.className = 'log-col-time';

  const levelSpan = document.createElement('span');
  levelSpan.className = 'log-col-level';

  const sourceSpan = document.createElement('span');
  sourceSpan.className = 'log-col-source';

  const msgSpan = document.createElement('span');
  msgSpan.className = 'log-col-msg';

  row.append(idxSpan, timeSpan, levelSpan, sourceSpan, msgSpan);

  // Cache child references to avoid querySelector inside hot render loop
  row._refs = {
    idxSpan,
    timeSpan,
    levelSpan,
    sourceSpan,
    msgSpan,
    lastLevel: '',
    lastActiveMatch: false
  };

  return row;
}

/**
 * Safely populates message text with optional search match highlighting using DOM nodes only.
 * @param {HTMLElement} container
 * @param {string} message
 * @param {RegExp | null} highlightRegex
 */
function renderMessageWithHighlights(container, message, highlightRegex) {
  if (!highlightRegex) {
    container.textContent = message;
    return;
  }

  // Clone or reset lastIndex safely for global regex
  const flags = highlightRegex.flags.includes('g')
    ? highlightRegex.flags
    : `${highlightRegex.flags}g`;
  const matcher = new RegExp(highlightRegex.source, flags);

  const frag = document.createDocumentFragment();
  let lastIndex = 0;
  let match;
  let matchSafety = 0;

  while ((match = matcher.exec(message)) !== null) {
    // Guard against zero-length regex matches causing infinite loops
    if (match[0].length === 0) {
      matcher.lastIndex += 1;
      if (matcher.lastIndex > message.length) break;
      continue;
    }

    if (match.index > lastIndex) {
      frag.appendChild(document.createTextNode(message.slice(lastIndex, match.index)));
    }

    const mark = document.createElement('mark');
    mark.className = 'search-highlight';
    mark.textContent = match[0];
    frag.appendChild(mark);

    lastIndex = match.index + match[0].length;
    if (++matchSafety > 100) break; // Prevent pathological DOM explosion on huge messages
  }

  if (lastIndex === 0) {
    container.textContent = message;
    return;
  }

  if (lastIndex < message.length) {
    frag.appendChild(document.createTextNode(message.slice(lastIndex)));
  }

  container.textContent = '';
  container.appendChild(frag);
}

/**
 * Creates the VirtualScroll engine bound to the terminal DOM elements.
 * @param {object} config
 * @param {HTMLElement} config.viewportEl
 * @param {HTMLElement} config.spacerEl
 * @param {HTMLElement} config.contentEl
 * @param {(rangeInfo: { start: number, end: number, total: number, domCount: number }) => void} [config.onRender]
 */
export function createVirtualScroll({ viewportEl, spacerEl, contentEl, onRender }) {
  /** @type {Array<HTMLDivElement & { _refs: object }>} */
  const rowPool = [];
  let items = [];
  let highlightRegex = null;
  let activeMatchIndex = -1;
  let rafId = null;
  let lastRange = { start: 0, end: 0, offset: 0 };
  let viewportHeight = viewportEl.clientHeight || 560;

  // Enforce max-height so browser zoom-out cannot expand viewport beyond 60-row budget
  const SAFE_MAX_VIEWPORT_HEIGHT = (MAX_RENDERED_ROWS - DEFAULT_OVERSCAN * 2) * ROW_HEIGHT;
  viewportEl.style.maxHeight = `${SAFE_MAX_VIEWPORT_HEIGHT}px`;

  function getPooledRow(poolIndex) {
    if (!rowPool[poolIndex]) {
      rowPool[poolIndex] = createRowElement();
    }
    return rowPool[poolIndex];
  }

  function updateRowData(row, log, filteredIndex) {
    const refs = row._refs;
    const isActiveMatch = filteredIndex === activeMatchIndex;

    refs.idxSpan.textContent = String(filteredIndex + 1);
    refs.timeSpan.textContent = formatDisplayTime(log.timestamp);
    refs.sourceSpan.textContent = log.source;

    if (refs.lastLevel !== log.level) {
      refs.levelSpan.textContent = log.level;
      refs.levelSpan.className = `log-col-level level-badge level-${log.level.toLowerCase()}`;
      row.dataset.level = log.level;
      refs.lastLevel = log.level;
    }

    if (refs.lastActiveMatch !== isActiveMatch) {
      row.classList.toggle('is-active-match', isActiveMatch);
      refs.lastActiveMatch = isActiveMatch;
    }

    row.dataset.index = String(filteredIndex);
    renderMessageWithHighlights(refs.msgSpan, log.message, highlightRegex);
  }

  function renderNow() {
    rafId = null;
    const totalCount = items.length;
    viewportHeight = viewportEl.clientHeight || 560;

    // Update spacer height
    const spacerHeight = totalCount * ROW_HEIGHT;
    spacerEl.style.height = `${spacerHeight}px`;

    if (totalCount === 0) {
      if (contentEl.childElementCount > 0) {
        contentEl.textContent = '';
      }
      lastRange = { start: 0, end: 0, offset: 0 };
      if (onRender) {
        onRender({ start: 0, end: 0, total: 0, domCount: 0 });
      }
      return;
    }

    const scrollTop = viewportEl.scrollTop;
    const range = getVisibleRange(scrollTop, viewportHeight, ROW_HEIGHT, totalCount, DEFAULT_OVERSCAN);
    lastRange = range;

    // Position virtual content via GPU transform
    contentEl.style.transform = `translate3d(0, ${range.offset}px, 0)`;

    const neededCount = Math.min(MAX_RENDERED_ROWS, range.end - range.start);
    const currentChildren = contentEl.children;

    // Adjust attached DOM children count to match neededCount (always <= 60)
    while (contentEl.childElementCount > neededCount) {
      contentEl.removeChild(contentEl.lastElementChild);
    }

    if (contentEl.childElementCount < neededCount) {
      const frag = document.createDocumentFragment();
      for (let i = contentEl.childElementCount; i < neededCount; i++) {
        frag.appendChild(getPooledRow(i));
      }
      contentEl.appendChild(frag);
    }

    // Populate visible slice into the attached pooled rows
    for (let i = 0; i < neededCount; i++) {
      const filteredIndex = range.start + i;
      const row = /** @type {HTMLDivElement & { _refs: object }} */ (currentChildren[i]);
      updateRowData(row, items[filteredIndex], filteredIndex);
    }

    // Development assertion & hard cap safeguard
    const actualDomCount = contentEl.querySelectorAll('.log-row').length;
    if (actualDomCount > MAX_RENDERED_ROWS) {
      while (contentEl.childElementCount > MAX_RENDERED_ROWS) {
        contentEl.removeChild(contentEl.lastElementChild);
      }
      console.error(
        `[VirtualScroll] DOM Cap Violation caught and trimmed: ${actualDomCount} > ${MAX_RENDERED_ROWS}`
      );
    }

    if (onRender) {
      onRender({
        start: range.start,
        end: range.start + neededCount,
        total: totalCount,
        domCount: Math.min(actualDomCount, MAX_RENDERED_ROWS)
      });
    }
  }

  function scheduleRender() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(renderNow);
  }

  function setItems(nextItems) {
    items = Array.isArray(nextItems) ? nextItems : [];
    // Update spacer height synchronously so auto-scroll & match-navigation
    // immediately read the accurate viewport.scrollHeight.
    spacerEl.style.height = `${items.length * ROW_HEIGHT}px`;
    scheduleRender();
  }

  function setHighlight(regex, activeIdx = -1) {
    highlightRegex = regex || null;
    activeMatchIndex = activeIdx;
    scheduleRender();
  }

  function setActiveMatchIndex(activeIdx) {
    activeMatchIndex = activeIdx;
    scheduleRender();
  }

  function getMaxScrollTop() {
    return Math.max(0, items.length * ROW_HEIGHT - (viewportEl.clientHeight || 0));
  }

  function getRange() {
    return { ...lastRange };
  }

  // Passive scroll listener for 60fps virtualized updates
  function handleScroll() {
    scheduleRender();
  }
  viewportEl.addEventListener('scroll', handleScroll, { passive: true });

  // ResizeObserver handles window resizes and browser zoom changes
  const resizeObserver = new ResizeObserver(() => {
    viewportHeight = viewportEl.clientHeight || 560;
    scheduleRender();
  });
  resizeObserver.observe(viewportEl);

  function destroy() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    viewportEl.removeEventListener('scroll', handleScroll);
    resizeObserver.disconnect();
    contentEl.textContent = '';
    rowPool.length = 0;
  }

  return {
    setItems,
    setHighlight,
    setActiveMatchIndex,
    scheduleRender,
    renderNow,
    getMaxScrollTop,
    getRange,
    destroy
  };
}
