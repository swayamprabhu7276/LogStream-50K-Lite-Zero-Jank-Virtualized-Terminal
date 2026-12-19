/**
 * External Generator Test Fixture
 * -------------------------------
 * Simulates an evaluator-provided external generator exposing window.LogStreamGenerator
 * with a different schema (severity instead of level, text instead of message,
 * numeric timestamps, and subscribe/unsubscribe + getInitialLogs).
 *
 * Modes:
 * - Default (full competition scale): 50,000 initial records, 25 logs/sec
 * - Fast test mode (?fixtureMode=fast or window.EXTERNAL_FIXTURE_MODE = 'fast'):
 *   200 initial records, 5 logs/sec
 */

(function attachExternalFixture(globalScope) {
  const isFastMode =
    globalScope.EXTERNAL_FIXTURE_MODE === 'fast' ||
    (typeof globalScope.location !== 'undefined' &&
      new URLSearchParams(globalScope.location.search).get('fixtureMode') === 'fast');

  const INITIAL_COUNT = isFastMode ? 200 : 50000;
  const LOGS_PER_SECOND = isFastMode ? 5 : 25;

  const listeners = new Set();
  let timerId = null;
  let seq = 900001;
  let paused = false;

  const SEVERITIES = ['INFO', 'WARNING', 'ERR', 'TRACE'];
  const SOURCES = ['EXT-INGEST', 'EXT-EDGE', 'EXT-BILLING'];

  function makeExternalRecord(id, tsOffsetMs = 0) {
    const severity = SEVERITIES[id % SEVERITIES.length];
    return {
      id,
      timestamp: Date.now() - tsOffsetMs,
      severity,
      text: `External stream event #${id} [severity=${severity}] latency=${10 + (id % 80)}ms`,
      service: SOURCES[id % SOURCES.length]
    };
  }

  globalScope.LogStreamGenerator = {
    getInitialLogs() {
      const initial = new Array(INITIAL_COUNT);
      for (let i = 0; i < INITIAL_COUNT; i++) {
        initial[i] = makeExternalRecord(seq++, (INITIAL_COUNT - i) * 50);
      }
      return initial;
    },

    subscribe(cb) {
      if (typeof cb === 'function') {
        listeners.add(cb);
      }
      return () => listeners.delete(cb);
    },

    unsubscribe(cb) {
      listeners.delete(cb);
    },

    start() {
      if (timerId !== null) return;
      paused = false;
      timerId = setInterval(() => {
        if (paused) return;
        const batch = new Array(LOGS_PER_SECOND);
        for (let i = 0; i < LOGS_PER_SECOND; i++) {
          batch[i] = makeExternalRecord(seq++);
        }
        listeners.forEach((cb) => cb(batch));
      }, 1000);
    },

    pause() {
      paused = true;
    },

    resume() {
      paused = false;
    },

    stop() {
      if (timerId !== null) {
        clearInterval(timerId);
        timerId = null;
      }
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
