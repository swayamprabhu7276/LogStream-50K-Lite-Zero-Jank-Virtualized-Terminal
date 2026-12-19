/**
 * External Generator Test Fixture
 * -------------------------------
 * Simulates an evaluator-provided external generator exposing window.LogStreamGenerator
 * with a different schema (severity instead of level, text instead of message,
 * numeric timestamps, and subscribe/unsubscribe + getInitialLogs).
 */

(function attachExternalFixture() {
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

  window.LogStreamGenerator = {
    getInitialLogs() {
      const initial = [];
      for (let i = 0; i < 200; i++) {
        initial.push(makeExternalRecord(seq++, (200 - i) * 50));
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
        const batch = [];
        for (let i = 0; i < 5; i++) {
          batch.push(makeExternalRecord(seq++));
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
})();
