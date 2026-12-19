/**
 * Keyword & Regex Search Engine + Match Navigator
 * ---------------------------------------------
 * - Case-insensitive keyword search across log messages.
 * - Optional Regex mode with syntax validation and safe failure handling.
 * - Tracks matching indices within the filtered dataset for Next/Prev Match.
 */

import { escapeRegExp } from './utils.js';

export function createLogSearch() {
  let query = '';
  let isRegex = false;
  let regexError = null;
  /** @type {RegExp | null} */
  let highlightRegex = null;
  /** @type {((log: object) => boolean) | null} */
  let predicate = null;
  /** @type {Array<number>} */
  let matchIndices = [];
  let currentCursor = -1;

  function compile() {
    regexError = null;
    highlightRegex = null;
    predicate = null;

    const trimmed = query;
    if (!trimmed) {
      return;
    }

    if (isRegex) {
      if (trimmed.length > 200) {
        regexError = 'Pattern too long (max 200 chars).';
        return;
      }
      try {
        // Test compile without 'g' flag for predicate, and with 'gi' for highlighting
        const testRe = new RegExp(trimmed, 'i');
        // Reject patterns that match empty string everywhere (e.g. "a*" or "^")
        if (testRe.test('') && trimmed !== '^$') {
          regexError = 'Pattern matches empty strings; refine regex.';
          return;
        }
        highlightRegex = new RegExp(trimmed, 'gi');
        predicate = (log) => {
          testRe.lastIndex = 0;
          return testRe.test(log.message);
        };
      } catch (err) {
        regexError = err instanceof Error ? err.message : 'Invalid regular expression';
      }
    } else {
      const lower = trimmed.toLowerCase();
      highlightRegex = new RegExp(escapeRegExp(trimmed), 'gi');
      predicate = (log) => log.message.toLowerCase().includes(lower);
    }
  }

  function setQuery(nextQuery) {
    query = typeof nextQuery === 'string' ? nextQuery : '';
    currentCursor = -1;
    compile();
  }

  function setRegexMode(enabled) {
    isRegex = Boolean(enabled);
    currentCursor = -1;
    compile();
  }

  function clear() {
    query = '';
    regexError = null;
    highlightRegex = null;
    predicate = null;
    matchIndices = [];
    currentCursor = -1;
  }

  /**
   * Rebuilds matchIndices from the current filteredLogs array.
   * @param {Array<object>} filteredLogs
   */
  function rebuildMatches(filteredLogs) {
    matchIndices = [];
    if (!predicate || !query) {
      currentCursor = -1;
      return;
    }

    for (let i = 0; i < filteredLogs.length; i++) {
      if (predicate(filteredLogs[i])) {
        matchIndices.push(i);
      }
    }

    if (matchIndices.length === 0) {
      currentCursor = -1;
    } else if (currentCursor >= matchIndices.length) {
      currentCursor = 0;
    }
  }

  /**
   * Incrementally checks newly appended filtered logs for matches.
   * @param {Array<object>} filteredLogs
   * @param {number} previousLength
   */
  function appendMatches(filteredLogs, previousLength) {
    if (!predicate || !query) return;
    for (let i = previousLength; i < filteredLogs.length; i++) {
      if (predicate(filteredLogs[i])) {
        matchIndices.push(i);
      }
    }
  }

  function nextMatch() {
    if (matchIndices.length === 0) {
      return null;
    }
    currentCursor = currentCursor < 0 ? 0 : (currentCursor + 1) % matchIndices.length;
    return {
      filteredIndex: matchIndices[currentCursor],
      cursor: currentCursor,
      totalMatches: matchIndices.length
    };
  }

  function prevMatch() {
    if (matchIndices.length === 0) {
      return null;
    }
    currentCursor =
      currentCursor <= 0 ? matchIndices.length - 1 : currentCursor - 1;
    return {
      filteredIndex: matchIndices[currentCursor],
      cursor: currentCursor,
      totalMatches: matchIndices.length
    };
  }

  function getActiveMatchFilteredIndex() {
    if (currentCursor < 0 || currentCursor >= matchIndices.length) {
      return -1;
    }
    return matchIndices[currentCursor];
  }

  function getState() {
    return {
      query,
      isRegex,
      regexError,
      hasActiveQuery: Boolean(query && !regexError),
      highlightRegex,
      predicate,
      matchCount: matchIndices.length,
      currentCursor,
      activeFilteredIndex: getActiveMatchFilteredIndex()
    };
  }

  return {
    setQuery,
    setRegexMode,
    clear,
    rebuildMatches,
    appendMatches,
    nextMatch,
    prevMatch,
    getActiveMatchFilteredIndex,
    getState
  };
}
