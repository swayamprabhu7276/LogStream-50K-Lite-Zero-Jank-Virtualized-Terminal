/**
 * Severity Filter Engine
 * ----------------------
 * Operates on the in-memory data model (never by hiding DOM rows).
 * Maintains a reliable mapping between filtered records and their original indices.
 */

import { VALID_LEVELS } from './utils.js';

export function createLogFilter() {
  const activeLevels = new Set(VALID_LEVELS);

  function toggleLevel(level) {
    if (!VALID_LEVELS.includes(level)) return false;
    if (activeLevels.has(level)) {
      activeLevels.delete(level);
    } else {
      activeLevels.add(level);
    }
    return true;
  }

  function setLevels(levels) {
    activeLevels.clear();
    for (const lvl of levels) {
      if (VALID_LEVELS.includes(lvl)) {
        activeLevels.add(lvl);
      }
    }
  }

  function resetFilters() {
    for (const lvl of VALID_LEVELS) {
      activeLevels.add(lvl);
    }
  }

  function isLevelActive(level) {
    return activeLevels.has(level);
  }

  function getActiveLevels() {
    return Array.from(activeLevels);
  }

  function isDefault() {
    return activeLevels.size === VALID_LEVELS.length;
  }

  /**
   * Recomputes the filtered dataset from allLogs given an optional search predicate.
   * @param {Array<object>} allLogs
   * @param {((log: object) => boolean) | null} searchPredicate
   * @returns {{ filteredLogs: Array<object>, originalIndices: Array<number> }}
   */
  function applyFilters(allLogs, searchPredicate = null) {
    const filteredLogs = [];
    const originalIndices = [];
    const noLevels = activeLevels.size === 0;

    if (noLevels) {
      return { filteredLogs, originalIndices };
    }

    const allLevelsActive = activeLevels.size === VALID_LEVELS.length;

    // Fast path: no severity filter and no search filter
    if (allLevelsActive && !searchPredicate) {
      for (let i = 0; i < allLogs.length; i++) {
        filteredLogs.push(allLogs[i]);
        originalIndices.push(i);
      }
      return { filteredLogs, originalIndices };
    }

    for (let i = 0; i < allLogs.length; i++) {
      const log = allLogs[i];
      if (!activeLevels.has(log.level)) continue;
      if (searchPredicate && !searchPredicate(log)) continue;
      filteredLogs.push(log);
      originalIndices.push(i);
    }

    return { filteredLogs, originalIndices };
  }

  /**
   * Incrementally appends incoming streaming logs that satisfy active filters.
   * Avoids full-array re-filtering on 25 logs/sec ticks.
   * @param {Array<object>} newLogs
   * @param {number} startOriginalIndex
   * @param {Array<object>} filteredLogs
   * @param {Array<number>} originalIndices
   * @param {((log: object) => boolean) | null} searchPredicate
   * @returns {number} Number of newly accepted filtered logs
   */
  function appendMatching(newLogs, startOriginalIndex, filteredLogs, originalIndices, searchPredicate = null) {
    if (activeLevels.size === 0) return 0;

    let added = 0;
    for (let i = 0; i < newLogs.length; i++) {
      const log = newLogs[i];
      if (!activeLevels.has(log.level)) continue;
      if (searchPredicate && !searchPredicate(log)) continue;
      filteredLogs.push(log);
      originalIndices.push(startOriginalIndex + i);
      added += 1;
    }
    return added;
  }

  return {
    toggleLevel,
    setLevels,
    resetFilters,
    isLevelActive,
    getActiveLevels,
    isDefault,
    applyFilters,
    appendMatching
  };
}
