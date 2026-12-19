/**
 * Reproducible Automated Test Suite for LOGSTREAM 50K
 * Run with: node tests/run-tests.mjs
 */

import assert from 'node:assert/strict';
import { createLogGenerator } from '../js/generator.js';
import { createGeneratorAdapter } from '../js/generator-adapter.js';
import { getVisibleRange, MAX_RENDERED_ROWS, ROW_HEIGHT } from '../js/virtual-scroll.js';
import { createLogFilter } from '../js/log-filter.js';
import { createLogSearch } from '../js/log-search.js';

let passed = 0;
function test(name, fn) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

// 1. Local generator: 50,000 initial logs + pause/resume/stop lifecycle
test('Local generator produces 50,000 initial logs and handles lifecycle', () => {
  let initialCount = 0;
  const statuses = [];
  const gen = createLogGenerator({
    initialCount: 50000,
    logsPerSecond: 25,
    onInitialLogs: (logs) => {
      initialCount = logs.length;
      assert.equal(logs[0].id, 1);
      assert.equal(logs[logs.length - 1].id, 50000);
    },
    onStatusChange: (s) => statuses.push(s.state)
  });

  gen.start();
  gen.start(); // Idempotent; must not duplicate initial emission or timers
  assert.equal(initialCount, 50000);
  assert.equal(gen.getStatus().state, 'running');
  assert.equal(gen.getStatus().logsPerSecond, 25);

  gen.pause();
  assert.equal(gen.getStatus().state, 'paused');

  gen.resume();
  assert.equal(gen.getStatus().state, 'running');

  gen.stop();
  assert.equal(gen.getStatus().state, 'stopped');
  gen.destroy();
  assert.ok(statuses.includes('running'));
  assert.ok(statuses.includes('paused'));
  assert.ok(statuses.includes('stopped'));
});

// 2. Virtualization range calculation & hard 60-row DOM cap (including extreme zoom-out)
test('getVisibleRange enforces MAX_RENDERED_ROWS <= 60 across top, middle, bottom, and zoom-out', () => {
  const total = 50000;
  const viewportHeights = [280, 520, 1200, 3000, 10000];
  const scrollPositions = [0, 5000, 700000, (total - 20) * ROW_HEIGHT];

  for (const vh of viewportHeights) {
    for (const st of scrollPositions) {
      const range = getVisibleRange(st, vh, ROW_HEIGHT, total, 5);
      const count = range.end - range.start;
      assert.ok(count > 0 && count <= MAX_RENDERED_ROWS, `Row count ${count} exceeded ${MAX_RENDERED_ROWS}`);
      assert.ok(range.start >= 0 && range.end <= total);
      assert.equal(range.offset, range.start * ROW_HEIGHT);
    }
  }
});

// 3. Severity filtering + incremental appendMatching
test('Log filter handles all 4 severities and incremental streaming batches', () => {
  const filter = createLogFilter();
  const baseLogs = [
    { id: 1, level: 'INFO', message: 'ok', source: 'A', timestamp: '' },
    { id: 2, level: 'WARN', message: 'slow', source: 'B', timestamp: '' },
    { id: 3, level: 'ERROR', message: 'fail', source: 'C', timestamp: '' },
    { id: 4, level: 'DEBUG', message: 'trace', source: 'D', timestamp: '' }
  ];

  filter.setLevels(['ERROR', 'WARN']);
  const { filteredLogs, originalIndices } = filter.applyFilters(baseLogs, null);
  assert.equal(filteredLogs.length, 2);
  assert.deepEqual(originalIndices, [1, 2]);

  const incoming = [
    { id: 5, level: 'INFO', message: 'ignored', source: 'A', timestamp: '' },
    { id: 6, level: 'ERROR', message: 'accepted', source: 'C', timestamp: '' }
  ];
  const added = filter.appendMatching(incoming, baseLogs.length, filteredLogs, originalIndices, null);
  assert.equal(added, 1);
  assert.equal(filteredLogs.length, 3);
  assert.deepEqual(originalIndices, [1, 2, 5]);
});

// 4. Keyword + Regex search and Next/Prev Match navigation on filtered indices
test('Log search validates regex and navigates filtered dataset indices', () => {
  const filter = createLogFilter();
  const search = createLogSearch();
  const logs = [
    { id: 1, level: 'INFO', message: 'Gateway healthy', source: 'GW', timestamp: '' },
    { id: 2, level: 'ERROR', message: 'Gateway 502 error', source: 'GW', timestamp: '' },
    { id: 3, level: 'WARN', message: 'Gateway latency high', source: 'GW', timestamp: '' },
    { id: 4, level: 'ERROR', message: 'Gateway 504 timeout', source: 'GW', timestamp: '' }
  ];

  filter.setLevels(['ERROR']);
  search.setQuery('Gateway');
  const { filteredLogs } = filter.applyFilters(logs, search.getState().predicate);
  assert.equal(filteredLogs.length, 2);

  search.rebuildMatches(filteredLogs);
  assert.equal(search.nextMatch().filteredIndex, 0);
  assert.equal(search.nextMatch().filteredIndex, 1);
  assert.equal(search.nextMatch().filteredIndex, 0); // wraps forward
  assert.equal(search.prevMatch().filteredIndex, 1); // wraps backward

  search.setRegexMode(true);
  search.setQuery('[');
  assert.ok(search.getState().regexError, 'Invalid regex must set regexError');
});

// 5. External generator fixture (50,000 initial records + 25/sec) via adapter
await (async () => {
  globalThis.EXTERNAL_FIXTURE_MODE = 'default';
  await import('./external-generator-fixture.js');

  const adapter = createGeneratorAdapter({
    initialSource: 'external',
    externalGenerator: globalThis.LogStreamGenerator,
    initialCount: 50000,
    logsPerSecond: 25
  });
  let initialBatchLen = 0;
  adapter.subscribe((ev) => {
    if (ev.type === 'initial') {
      initialBatchLen = ev.logs.length;
    }
  });

  adapter.connect();
  adapter.start();
  assert.equal(initialBatchLen, 50000, 'External fixture must emit 50,000 initial records by default');
  assert.equal(adapter.getStatus().sourceMode, 'external');
  assert.equal(adapter.getStatus().capabilities.canPause, true);

  // Switch back to local without leaving external stream active
  const switchRes = adapter.switchSource('local', { resetData: true, autoStart: false });
  assert.equal(switchRes.switched, true);
  assert.equal(adapter.getStatus().sourceMode, 'local');
  adapter.disconnect();
  passed += 1;
  console.log('PASS: External generator fixture (50,000 initial) and adapter source switching');
})();

// 6. Malformed external records & duplicate ID resilience
test('Generator adapter safely skips malformed records and deduplicates IDs', () => {
  const mockExt = {
    getInitialLogs: () => [
      { id: 10, timestamp: 1700000000000, severity: 'WARNING', text: 'disk 85%', service: 'DISK' },
      { severity: 'ERR', text: 'bad gateway' },
      null,
      'invalid-string',
      { id: 10, timestamp: new Date('2026-12-20T10:00:00Z'), type: 'TRACE', msg: 'dup id' }
    ],
    subscribe: () => () => {},
    start: () => {},
    stop: () => {}
  };

  const adapter = createGeneratorAdapter({ initialSource: 'external', externalGenerator: mockExt });
  let normalized = [];
  adapter.subscribe((ev) => {
    if (ev.type === 'initial') normalized = ev.logs;
  });

  adapter.connect();
  adapter.start();
  assert.equal(normalized.length, 3);
  assert.equal(normalized[0].level, 'WARN');
  assert.equal(normalized[1].level, 'ERROR');
  assert.equal(normalized[2].level, 'DEBUG');
  assert.notEqual(normalized[0].id, normalized[2].id);
  assert.equal(adapter.getStatus().malformedCount, 2);
  adapter.disconnect();
});

console.log(`\nALL ${passed} AUTOMATED TESTS PASSED`);
