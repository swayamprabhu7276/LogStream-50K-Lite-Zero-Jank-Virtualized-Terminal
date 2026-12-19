/**
 * Live Statistics Controller
 * --------------------------
 * Updates TOTAL LOGS, FILTERED COUNT, ACTIVE DOM NODES,
 * visible range readout, and match counter via batched rAF updates.
 */

export function createStatistics(elements) {
  const {
    totalLogsEl,
    filteredCountEl,
    domNodesEl,
    visibleRangeEl,
    matchStatusEl
  } = elements;

  let pending = null;
  let rafId = null;

  const numberFormatter = new Intl.NumberFormat('en-US');

  function flush() {
    rafId = null;
    if (!pending) return;

    const {
      totalLogs,
      filteredCount,
      domNodes,
      rangeStart,
      rangeEnd,
      hasActiveSearch,
      matchCursor,
      matchCount
    } = pending;

    if (totalLogsEl) {
      totalLogsEl.textContent = numberFormatter.format(totalLogs);
    }
    if (filteredCountEl) {
      filteredCountEl.textContent = numberFormatter.format(filteredCount);
    }
    if (domNodesEl) {
      domNodesEl.textContent = `${domNodes} / 60`;
    }
    if (visibleRangeEl) {
      if (filteredCount === 0) {
        visibleRangeEl.textContent = 'Showing 0 of 0';
      } else {
        visibleRangeEl.textContent = `Rows ${numberFormatter.format(rangeStart + 1)}–${numberFormatter.format(rangeEnd)} of ${numberFormatter.format(filteredCount)}`;
      }
    }
    if (matchStatusEl) {
      if (!hasActiveSearch) {
        matchStatusEl.textContent = '0 matches';
      } else if (matchCount === 0) {
        matchStatusEl.textContent = '0 matches';
      } else if (matchCursor >= 0) {
        matchStatusEl.textContent = `${matchCursor + 1} / ${numberFormatter.format(matchCount)}`;
      } else {
        matchStatusEl.textContent = `${numberFormatter.format(matchCount)} matches`;
      }
    }
  }

  function update(snapshot) {
    pending = snapshot;
    if (rafId === null) {
      rafId = requestAnimationFrame(flush);
    }
  }

  function destroy() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  return {
    update,
    destroy
  };
}
