/**
 * LOGSTREAM 50K (LITE) — Application Entry Point
 * ----------------------------------------------
 * Coordinates the Generator Adapter, Virtual Scroll Engine, Auto-Scroll,
 * Severity Filter, Keyword/Regex Search, and Live Statistics.
 */

import { createGeneratorAdapter } from './generator-adapter.js';
import { createVirtualScroll, ROW_HEIGHT } from './virtual-scroll.js';
import { createAutoScroll } from './auto-scroll.js';
import { createLogFilter } from './log-filter.js';
import { createLogSearch } from './log-search.js';
import { createStatistics } from './statistics.js';
import { debounce } from './utils.js';

function initApp() {
  // DOM References
  const dom = {
    connectionPill: document.getElementById('connection-status-pill'),
    connectionText: document.getElementById('connection-status-text'),
    sourceSelect: /** @type {HTMLSelectElement} */ (document.getElementById('source-select')),
    streamBadge: document.getElementById('stream-state-badge'),
    streamStateText: document.getElementById('stream-state-text'),
    adapterBanner: document.getElementById('adapter-banner'),
    adapterBannerText: document.getElementById('adapter-banner-text'),

    totalLogsEl: document.getElementById('stat-total-logs'),
    filteredCountEl: document.getElementById('stat-filtered-count'),
    domNodesEl: document.getElementById('stat-dom-nodes'),
    filterMetaEl: document.getElementById('stat-filter-meta'),

    filterButtons: Array.from(document.querySelectorAll('.filter-btn[data-level]')),
    btnResetFilters: document.getElementById('btn-reset-filters'),

    searchInput: /** @type {HTMLInputElement} */ (document.getElementById('search-input')),
    btnClearSearch: document.getElementById('btn-clear-search'),
    btnRegexToggle: document.getElementById('btn-regex-toggle'),
    matchCounterEl: document.getElementById('match-counter'),
    btnPrevMatch: /** @type {HTMLButtonElement} */ (document.getElementById('btn-prev-match')),
    btnNextMatch: /** @type {HTMLButtonElement} */ (document.getElementById('btn-next-match')),
    searchErrorBar: document.getElementById('search-error-bar'),
    searchErrorText: document.getElementById('search-error-text'),

    viewportEl: document.getElementById('terminal-viewport'),
    spacerEl: document.getElementById('virtual-spacer'),
    contentEl: document.getElementById('virtual-content'),
    emptyStateEl: document.getElementById('terminal-empty-state'),
    btnFloatingLatest: document.getElementById('btn-floating-latest'),

    btnPause: /** @type {HTMLButtonElement} */ (document.getElementById('btn-pause-stream')),
    btnResume: /** @type {HTMLButtonElement} */ (document.getElementById('btn-resume-stream')),
    btnBottomLatest: document.getElementById('btn-bottom-latest'),
    autoScrollIndicator: document.getElementById('autoscroll-indicator'),
    visibleRangeEl: document.getElementById('visible-range-text')
  };

  // In-memory data model
  /** @type {Array<object>} */
  let allLogs = [];
  /** @type {Array<object>} */
  let filteredLogs = [];
  /** @type {Array<number>} */
  let originalIndices = [];
  let lastDomCount = 0;

  // Subsystems
  const logFilter = createLogFilter();
  const logSearch = createLogSearch();

  const stats = createStatistics({
    totalLogsEl: dom.totalLogsEl,
    filteredCountEl: dom.filteredCountEl,
    domNodesEl: dom.domNodesEl,
    visibleRangeEl: dom.visibleRangeEl,
    matchStatusEl: dom.matchCounterEl
  });

  const virtualScroll = createVirtualScroll({
    viewportEl: dom.viewportEl,
    spacerEl: dom.spacerEl,
    contentEl: dom.contentEl,
    onRender: ({ start, end, total, domCount }) => {
      lastDomCount = domCount;
      updateStats(start, end, domCount);
      dom.emptyStateEl.classList.toggle('is-hidden', total > 0);
    }
  });

  const autoScroll = createAutoScroll({
    viewportEl: dom.viewportEl,
    onStickyChange: (isSticky) => {
      updateAutoScrollUI(isSticky);
    }
  });

  const adapter = createGeneratorAdapter({
    initialSource: 'local',
    initialCount: 50000,
    logsPerSecond: 25
  });

  // UI Sync Helpers
  function updateStats(rangeStart, rangeEnd, domCount) {
    const searchState = logSearch.getState();
    stats.update({
      totalLogs: allLogs.length,
      filteredCount: filteredLogs.length,
      domNodes: domCount,
      rangeStart,
      rangeEnd,
      hasActiveSearch: searchState.hasActiveQuery,
      matchCursor: searchState.currentCursor,
      matchCount: searchState.matchCount
    });
  }

  function updateAutoScrollUI(isSticky) {
    dom.btnFloatingLatest.classList.toggle('is-hidden', isSticky);
    dom.autoScrollIndicator.textContent = isSticky ? 'Auto-scroll: ON' : 'Auto-scroll: PAUSED';
    dom.autoScrollIndicator.classList.toggle('is-sticky', isSticky);
    dom.autoScrollIndicator.classList.toggle('is-paused', !isSticky);
  }

  function updateSearchUI() {
    const searchState = logSearch.getState();
    dom.btnClearSearch.classList.toggle('is-hidden', searchState.query.length === 0);

    if (searchState.regexError) {
      dom.searchErrorBar.classList.remove('is-hidden');
      dom.searchErrorText.textContent = `Invalid regex: ${searchState.regexError}`;
    } else {
      dom.searchErrorBar.classList.add('is-hidden');
      dom.searchErrorText.textContent = '';
    }

    const hasMatches = searchState.hasActiveQuery && searchState.matchCount > 0;
    dom.btnPrevMatch.disabled = !hasMatches;
    dom.btnNextMatch.disabled = !hasMatches;
  }

  function updateFilterUI() {
    for (const btn of dom.filterButtons) {
      const level = btn.dataset.level;
      const active = logFilter.isLevelActive(level);
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    const activeLevels = logFilter.getActiveLevels();
    if (activeLevels.length === 4) {
      dom.filterMetaEl.textContent = 'All severities active';
    } else if (activeLevels.length === 0) {
      dom.filterMetaEl.textContent = 'No severities selected';
    } else {
      dom.filterMetaEl.textContent = `Active: ${activeLevels.join(', ')}`;
    }
  }

  function updateAdapterStatusUI(status) {
    dom.connectionPill.classList.toggle('is-disconnected', !status.connected);
    dom.connectionText.textContent = status.connected
      ? `Connected (${status.sourceMode.toUpperCase()})`
      : 'Disconnected';

    dom.streamBadge.classList.remove('is-live', 'is-paused', 'is-stopped', 'is-error');
    if (status.state === 'running') {
      dom.streamBadge.classList.add('is-live');
      dom.streamStateText.textContent = 'LIVE';
    } else if (status.state === 'paused') {
      dom.streamBadge.classList.add('is-paused');
      dom.streamStateText.textContent = 'PAUSED';
    } else if (status.state === 'error' || status.state === 'unavailable') {
      dom.streamBadge.classList.add('is-error');
      dom.streamStateText.textContent = status.state.toUpperCase();
    } else {
      dom.streamBadge.classList.add('is-stopped');
      dom.streamStateText.textContent = status.state.toUpperCase();
    }

    const canPause = status.connected && status.capabilities.canPause && status.state === 'running';
    const canResume = status.connected && status.capabilities.canResume && status.state === 'paused';
    dom.btnPause.disabled = !canPause;
    dom.btnResume.disabled = !canResume;

    if (status.lastError) {
      dom.adapterBanner.classList.remove('is-hidden');
      dom.adapterBannerText.textContent = status.lastError;
    } else if (status.sourceMode === 'external' && (!status.capabilities.canPause || !status.capabilities.canResume)) {
      dom.adapterBanner.classList.remove('is-hidden');
      dom.adapterBannerText.textContent = 'External generator active: pause/resume not exposed by external source.';
    } else {
      dom.adapterBanner.classList.add('is-hidden');
      dom.adapterBannerText.textContent = '';
    }
  }

  function recomputeFilteredAndRender({ scrollIfSticky = false } = {}) {
    const searchState = logSearch.getState();
    const result = logFilter.applyFilters(allLogs, searchState.predicate);
    filteredLogs = result.filteredLogs;
    originalIndices = result.originalIndices;

    logSearch.rebuildMatches(filteredLogs);
    const updatedSearch = logSearch.getState();

    virtualScroll.setHighlight(updatedSearch.highlightRegex, updatedSearch.activeFilteredIndex);
    virtualScroll.setItems(filteredLogs);

    updateSearchUI();
    const range = virtualScroll.getRange();
    updateStats(range.start, range.end, lastDomCount);

    if (scrollIfSticky) {
      autoScroll.onContentUpdated();
    }
  }

  function navigateToMatch(matchResult) {
    if (!matchResult) return;
    const { filteredIndex } = matchResult;
    const viewportHeight = dom.viewportEl.clientHeight || 520;
    const centeredTop = Math.max(
      0,
      filteredIndex * ROW_HEIGHT - Math.floor(viewportHeight / 2) + Math.floor(ROW_HEIGHT / 2)
    );

    virtualScroll.setActiveMatchIndex(filteredIndex);
    autoScroll.scrollToPosition(centeredTop, 'search-nav');
    virtualScroll.scheduleRender();

    const range = virtualScroll.getRange();
    updateStats(range.start, range.end, lastDomCount);
  }

  // Subscribe to Generator Adapter
  adapter.subscribe((event) => {
    if (event.type === 'reset') {
      allLogs = [];
      filteredLogs = [];
      originalIndices = [];
      logSearch.rebuildMatches(filteredLogs);
      virtualScroll.setItems(filteredLogs);
      updateSearchUI();
      return;
    }

    if (event.type === 'initial') {
      allLogs = event.logs.slice();
      recomputeFilteredAndRender({ scrollIfSticky: true });
      virtualScroll.renderNow();
      return;
    }

    if (event.type === 'batch') {
      const startOriginalIdx = allLogs.length;
      for (let i = 0; i < event.logs.length; i++) {
        allLogs.push(event.logs[i]);
      }

      const prevFilteredLen = filteredLogs.length;
      const searchState = logSearch.getState();
      const added = logFilter.appendMatching(
        event.logs,
        startOriginalIdx,
        filteredLogs,
        originalIndices,
        searchState.predicate
      );

      if (added > 0) {
        logSearch.appendMatches(filteredLogs, prevFilteredLen);
        virtualScroll.setItems(filteredLogs);
        updateSearchUI();
        autoScroll.onContentUpdated();
      } else {
        const range = virtualScroll.getRange();
        updateStats(range.start, range.end, lastDomCount);
      }
      return;
    }

    if (event.type === 'status') {
      updateAdapterStatusUI(event.status);
    }
  });

  // Wire Severity Filter Controls
  for (const btn of dom.filterButtons) {
    btn.addEventListener('click', () => {
      const level = btn.dataset.level;
      if (logFilter.toggleLevel(level)) {
        updateFilterUI();
        recomputeFilteredAndRender({ scrollIfSticky: true });
      }
    });
  }

  dom.btnResetFilters.addEventListener('click', () => {
    logFilter.resetFilters();
    updateFilterUI();
    recomputeFilteredAndRender({ scrollIfSticky: true });
  });

  // Wire Search Controls
  const handleSearchInput = debounce(() => {
    logSearch.setQuery(dom.searchInput.value);
    recomputeFilteredAndRender({ scrollIfSticky: false });
  }, 120);

  dom.searchInput.addEventListener('input', () => {
    dom.btnClearSearch.classList.toggle('is-hidden', dom.searchInput.value.length === 0);
    handleSearchInput();
  });

  dom.searchInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleSearchInput.cancel();
      // Ensure latest query is compiled before navigating
      if (logSearch.getState().query !== dom.searchInput.value) {
        logSearch.setQuery(dom.searchInput.value);
        recomputeFilteredAndRender({ scrollIfSticky: false });
      }
      const res = event.shiftKey ? logSearch.prevMatch() : logSearch.nextMatch();
      navigateToMatch(res);
    } else if (event.key === 'Escape') {
      dom.searchInput.value = '';
      handleSearchInput.cancel();
      logSearch.clear();
      recomputeFilteredAndRender({ scrollIfSticky: false });
    }
  });

  dom.btnClearSearch.addEventListener('click', () => {
    dom.searchInput.value = '';
    handleSearchInput.cancel();
    logSearch.clear();
    recomputeFilteredAndRender({ scrollIfSticky: false });
    dom.searchInput.focus();
  });

  dom.btnRegexToggle.addEventListener('click', () => {
    const nextRegex = !logSearch.getState().isRegex;
    logSearch.setRegexMode(nextRegex);
    dom.btnRegexToggle.classList.toggle('is-active', nextRegex);
    dom.btnRegexToggle.setAttribute('aria-pressed', String(nextRegex));
    recomputeFilteredAndRender({ scrollIfSticky: false });
  });

  dom.btnNextMatch.addEventListener('click', () => {
    navigateToMatch(logSearch.nextMatch());
  });

  dom.btnPrevMatch.addEventListener('click', () => {
    navigateToMatch(logSearch.prevMatch());
  });

  // Wire Stream & Auto-Scroll Controls
  dom.btnPause.addEventListener('click', () => {
    adapter.pause();
  });

  dom.btnResume.addEventListener('click', () => {
    adapter.resume();
  });

  dom.btnFloatingLatest.addEventListener('click', () => {
    autoScroll.jumpToLatest();
  });

  dom.btnBottomLatest.addEventListener('click', () => {
    autoScroll.jumpToLatest();
  });

  // Wire Developer Source Switcher
  dom.sourceSelect.addEventListener('change', () => {
    const selected = dom.sourceSelect.value === 'external' ? 'external' : 'local';
    const result = adapter.switchSource(selected, { resetData: true, autoStart: true });
    if (!result.switched) {
      dom.sourceSelect.value = 'local';
    }
  });

  // Global keyboard shortcut: '/' focuses search input
  document.addEventListener('keydown', (event) => {
    if (
      event.key === '/' &&
      document.activeElement !== dom.searchInput &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey
    ) {
      event.preventDefault();
      dom.searchInput.focus();
    }
  });

  // Expose minimal inspection handle for testing/verification
  window.__LOGSTREAM__ = {
    getStats: () => ({
      totalLogs: allLogs.length,
      filteredCount: filteredLogs.length,
      domRows: document.querySelectorAll('.log-row').length,
      adapter: adapter.getStatus(),
      autoScroll: autoScroll.getState(),
      search: logSearch.getState()
    }),
    getOriginalIndex: (filteredIdx) => originalIndices[filteredIdx] ?? -1,
    adapter
  };

  // Boot
  updateFilterUI();
  updateAutoScrollUI(true);
  updateSearchUI();
  adapter.connect();
  adapter.start();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}
