/**
 * Shared utility helpers for LogStream 50K.
 * Pure functions with zero DOM or framework dependencies.
 */

export const VALID_LEVELS = Object.freeze(['INFO', 'WARN', 'ERROR', 'DEBUG']);

/**
 * Escapes special regular expression characters in a literal string.
 * @param {string} str
 * @returns {string}
 */
export function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Clamps a numeric value between min and max (inclusive).
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/**
 * Normalizes arbitrary severity/level/type values to one of the 4 canonical levels.
 * @param {unknown} rawLevel
 * @returns {'INFO' | 'WARN' | 'ERROR' | 'DEBUG'}
 */
export function normalizeLevel(rawLevel) {
  if (typeof rawLevel !== 'string') {
    return 'INFO';
  }
  const upper = rawLevel.trim().toUpperCase();
  if (upper === 'INFO' || upper === 'INFORMATION' || upper === 'LOG') return 'INFO';
  if (upper === 'WARN' || upper === 'WARNING') return 'WARN';
  if (upper === 'ERROR' || upper === 'ERR' || upper === 'FATAL' || upper === 'CRITICAL') return 'ERROR';
  if (upper === 'DEBUG' || upper === 'TRACE' || upper === 'VERBOSE') return 'DEBUG';
  return 'INFO';
}

/**
 * Formats an ISO timestamp string into compact terminal display format: HH:MM:SS.mmm
 * Falls back gracefully for non-ISO strings.
 * @param {string} isoString
 * @returns {string}
 */
export function formatDisplayTime(isoString) {
  if (typeof isoString === 'string' && isoString.length >= 23 && isoString[10] === 'T') {
    // Fast path for standard ISO 8601: "2026-12-20T10:00:00.000Z" -> "10:00:00.000"
    return isoString.slice(11, 23);
  }
  const parsed = new Date(isoString);
  if (Number.isNaN(parsed.getTime())) {
    return '00:00:00.000';
  }
  return parsed.toISOString().slice(11, 23);
}

/**
 * Creates a debounced version of a function with a .cancel() method.
 * @template {(...args: any[]) => void} T
 * @param {T} fn
 * @param {number} waitMs
 * @returns {T & { cancel: () => void }}
 */
export function debounce(fn, waitMs) {
  let timerId = null;

  const debounced = function (...args) {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
    timerId = setTimeout(() => {
      timerId = null;
      fn.apply(this, args);
    }, waitMs);
  };

  debounced.cancel = function () {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  };

  return /** @type {T & { cancel: () => void }} */ (debounced);
}
