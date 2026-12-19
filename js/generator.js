/**
 * Local development log stream generator.
 * Pure data producer — never touches the DOM or UI.
 *
 * Interface:
 * createLogGenerator({
 *   initialCount: 50000,
 *   logsPerSecond: 25,
 *   onInitialLogs: (logs) => {},
 *   onLogBatch: (logs) => {},
 *   onStatusChange: (status) => {}
 * })
 */

const SOURCES = [
  'API-GW',
  'AUTH-SVC',
  'DB-POOL',
  'CACHE',
  'WORKER',
  'SCHEDULER',
  'INGEST',
  'ROUTER'
];

const MESSAGE_TEMPLATES = {
  INFO: [
    (i, src) => `GET /api/v2/streams/${1000 + (i % 900)} 200 OK (${4 + (i % 42)}ms) [${src}]`,
    (i, src) => `POST /api/v2/events/ingest batch=${10 + (i % 50)} accepted (${8 + (i % 35)}ms)`,
    (i, src) => `Session token verified for user_id=${10000 + (i % 4500)}`,
    (i, src) => `Healthcheck passed: active_conns=${12 + (i % 120)} heap_mb=${180 + (i % 240)}`,
    (i, src) => `Cache hit key=cfg:tenant:${i % 300} ttl=${60 + (i % 540)}s`,
    (i, src) => `Job #${50000 + i} completed cleanly in ${14 + (i % 90)}ms`
  ],
  WARN: [
    (i, src) => `Slow query detected: SELECT * FROM events WHERE tenant_id=${i % 99} took ${310 + (i % 490)}ms`,
    (i, src) => `Connection pool saturation at ${75 + (i % 20)}% capacity on ${src}`,
    (i, src) => `Cache miss key=session:${(i * 17) % 9999}; falling back to primary store`,
    (i, src) => `Rate limit threshold approaching for client 10.24.${i % 255}.${(i * 3) % 255} (88%)`,
    (i, src) => `Retry attempt #${1 + (i % 3)} scheduled for webhook delivery id=wh_${i}`
  ],
  ERROR: [
    (i, src) => `Upstream gateway timeout 504 after 5000ms on POST /api/v2/dispatch [req_${i}]`,
    (i, src) => `Database connection refused by replica-0${1 + (i % 3)}: ECONNRESET`,
    (i, src) => `JWT signature validation failed: token expired for sub=svc_${i % 40}`,
    (i, src) => `Unhandled promise rejection in ${src}: PayloadTooLargeError (exceeded 4MB)`,
    (i, src) => `502 Bad Gateway from upstream cluster node-${1 + (i % 8)} during shard rebalance`
  ],
  DEBUG: [
    (i, src) => `Dispatching frame seq=${i} payload_bytes=${256 + (i % 2048)}`,
    (i, src) => `GC minor pause completed in ${(0.4 + (i % 15) * 0.1).toFixed(1)}ms`,
    (i, src) => `Evaluating route table match: /v2/metrics -> handler_metrics_${i % 6}`,
    (i, src) => `Acquired mutex lock:shard_${i % 16} wait=${i % 5}ms`,
    (i, src) => `Heartbeat ACK received from peer=172.16.0.${10 + (i % 40)}`
  ]
};

/**
 * Deterministic-distribution level selector (~55% INFO, 20% DEBUG, 15% WARN, 10% ERROR).
 * @param {number} seq
 * @returns {'INFO' | 'WARN' | 'ERROR' | 'DEBUG'}
 */
function pickLevel(seq) {
  const bucket = seq % 20;
  if (bucket < 11) return 'INFO';
  if (bucket < 15) return 'DEBUG';
  if (bucket < 18) return 'WARN';
  return 'ERROR';
}

/**
 * Builds a single canonical log record.
 * @param {number} id
 * @param {number} timestampMs
 * @returns {{ id: number, timestamp: string, level: string, message: string, source: string }}
 */
function createRecord(id, timestampMs) {
  const level = pickLevel(id);
  const source = SOURCES[id % SOURCES.length];
  const templates = MESSAGE_TEMPLATES[level];
  const message = templates[id % templates.length](id, source);

  return {
    id,
    timestamp: new Date(timestampMs).toISOString(),
    level,
    message,
    source
  };
}

/**
 * Creates a controllable log stream generator.
 * @param {object} [options]
 * @param {number} [options.initialCount=50000]
 * @param {number} [options.logsPerSecond=25]
 * @param {(logs: Array<object>) => void} [options.onInitialLogs]
 * @param {(logs: Array<object>) => void} [options.onLogBatch]
 * @param {(status: object) => void} [options.onStatusChange]
 */
export function createLogGenerator(options = {}) {
  const initialCount = Number.isFinite(options.initialCount) ? Math.max(0, options.initialCount) : 50000;
  const logsPerSecond = Number.isFinite(options.logsPerSecond) ? Math.max(1, options.logsPerSecond) : 25;

  let onInitialLogs = typeof options.onInitialLogs === 'function' ? options.onInitialLogs : null;
  let onLogBatch = typeof options.onLogBatch === 'function' ? options.onLogBatch : null;
  let onStatusChange = typeof options.onStatusChange === 'function' ? options.onStatusChange : null;

  let state = 'idle'; // 'idle' | 'running' | 'paused' | 'stopped' | 'destroyed'
  let nextId = 1;
  let totalGenerated = 0;
  let intervalId = null;
  let hasEmittedInitial = false;

  function emitStatus() {
    if (onStatusChange) {
      onStatusChange(getStatus());
    }
  }

  function clearStreamTimer() {
    if (intervalId !== null) {
      clearInterval(intervalId);
      intervalId = null;
    }
  }

  function startStreamTimer() {
    clearStreamTimer();
    intervalId = setInterval(() => {
      if (state !== 'running') return;
      const now = Date.now();
      const batch = new Array(logsPerSecond);
      for (let i = 0; i < logsPerSecond; i++) {
        // Spread timestamps slightly across the 1s window for realistic ordering
        batch[i] = createRecord(nextId++, now - (logsPerSecond - 1 - i) * 35);
      }
      totalGenerated += logsPerSecond;
      if (onLogBatch) {
        onLogBatch(batch);
      }
    }, 1000);
  }

  function start() {
    if (state === 'destroyed') {
      throw new Error('Cannot start a destroyed log generator.');
    }
    if (state === 'running') {
      return;
    }

    if (!hasEmittedInitial && initialCount > 0) {
      hasEmittedInitial = true;
      const now = Date.now();
      // Historical logs span the last ~50 minutes (60ms apart) up to now
      const startTime = now - initialCount * 60;
      const initialLogs = new Array(initialCount);
      for (let i = 0; i < initialCount; i++) {
        initialLogs[i] = createRecord(nextId++, startTime + i * 60);
      }
      totalGenerated += initialCount;
      if (onInitialLogs) {
        onInitialLogs(initialLogs);
      }
    }

    state = 'running';
    startStreamTimer();
    emitStatus();
  }

  function pause() {
    if (state !== 'running') return;
    clearStreamTimer();
    state = 'paused';
    emitStatus();
  }

  function resume() {
    if (state !== 'paused') return;
    state = 'running';
    startStreamTimer();
    emitStatus();
  }

  function stop() {
    if (state === 'destroyed' || state === 'stopped') return;
    clearStreamTimer();
    state = 'stopped';
    emitStatus();
  }

  function destroy() {
    clearStreamTimer();
    state = 'destroyed';
    emitStatus();
    onInitialLogs = null;
    onLogBatch = null;
    onStatusChange = null;
  }

  function getStatus() {
    return {
      state,
      totalGenerated,
      logsPerSecond,
      initialCount
    };
  }

  return {
    start,
    pause,
    resume,
    stop,
    destroy,
    getStatus
  };
}
