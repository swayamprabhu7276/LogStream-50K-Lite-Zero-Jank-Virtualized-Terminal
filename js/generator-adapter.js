/**
 * Generator Adapter
 * -----------------
 * Decouples the application from any specific log generator implementation.
 * All incoming log records (local or external) pass through this adapter
 * and are normalized into the canonical log structure:
 *
 * {
 *   id: number | string,
 *   timestamp: string (ISO-8601),
 *   level: 'INFO' | 'WARN' | 'ERROR' | 'DEBUG',
 *   message: string,
 *   source: string
 * }
 */

import { createLogGenerator } from './generator.js';
import { normalizeLevel } from './utils.js';

/**
 * Normalizes a timestamp input (string, number, or Date) into an ISO-8601 string.
 * @param {unknown} rawTs
 * @returns {string}
 */
function normalizeTimestamp(rawTs) {
  if (rawTs instanceof Date) {
    return Number.isNaN(rawTs.getTime()) ? new Date().toISOString() : rawTs.toISOString();
  }
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    const d = new Date(rawTs);
    return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
  }
  if (typeof rawTs === 'string' && rawTs.trim().length > 0) {
    const trimmed = rawTs.trim();
    // Fast path if already ISO-like
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(trimmed)) {
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return new Date().toISOString();
}

/**
 * Creates the Generator Adapter controller.
 * @param {object} [options]
 * @param {'local' | 'external'} [options.initialSource='local']
 * @param {object | Function | null} [options.externalGenerator=null]
 * @param {number} [options.initialCount=50000]
 * @param {number} [options.logsPerSecond=25]
 */
export function createGeneratorAdapter(options = {}) {
  const initialCount = Number.isFinite(options.initialCount) ? options.initialCount : 50000;
  const logsPerSecond = Number.isFinite(options.logsPerSecond) ? options.logsPerSecond : 25;

  let customExternal = options.externalGenerator || null;
  let sourceMode = options.initialSource === 'external' ? 'external' : 'local';
  let activeController = null;
  let externalUnsubscribe = null;
  let connected = false;
  let streamState = 'idle'; // 'idle' | 'running' | 'paused' | 'stopped' | 'unavailable' | 'error'
  let lastError = null;
  let malformedCount = 0;
  let fallbackIdCounter = 1;
  const seenIds = new Set();

  let capabilities = {
    canPause: true,
    canResume: true,
    canStop: true
  };

  /** @type {Set<(event: { type: 'initial' | 'batch' | 'status' | 'reset', logs?: Array<object>, status?: object }) => void>} */
  const subscribers = new Set();

  function getExternalProvider() {
    if (customExternal) return customExternal;
    if (typeof window !== 'undefined' && window.LogStreamGenerator) {
      return window.LogStreamGenerator;
    }
    return null;
  }

  function isExternalAvailable() {
    const provider = getExternalProvider();
    return Boolean(
      provider &&
      (typeof provider === 'function' ||
        (typeof provider === 'object' && typeof provider.start === 'function'))
    );
  }

  /**
   * Validates and normalizes an incoming raw log record.
   * Returns null if the record is fundamentally malformed.
   * Never treats log strings as HTML.
   * @param {unknown} raw
   * @returns {{ id: number | string, timestamp: string, level: 'INFO'|'WARN'|'ERROR'|'DEBUG', message: string, source: string } | null}
   */
  function normalizeLog(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      malformedCount += 1;
      return null;
    }

    const record = /** @type {Record<string, unknown>} */ (raw);

    // Extract message from common field names
    const rawMessage = record.message ?? record.text ?? record.msg;
    if (rawMessage === undefined && record.level === undefined && record.severity === undefined && record.type === undefined) {
      malformedCount += 1;
      return null;
    }

    const message = rawMessage == null ? '' : String(rawMessage);
    const level = normalizeLevel(record.level ?? record.severity ?? record.type);
    const timestamp = normalizeTimestamp(record.timestamp ?? record.time ?? record.ts ?? record.date);

    const rawSource = record.source ?? record.service ?? record.origin ?? record.logger;
    const source = typeof rawSource === 'string' && rawSource.trim().length > 0
      ? rawSource.trim().slice(0, 24)
      : (sourceMode === 'external' ? 'EXTERNAL' : 'SERVER');

    // Ensure unique ID
    let id = record.id;
    if (id === undefined || id === null || id === '' || seenIds.has(id)) {
      while (seenIds.has(fallbackIdCounter)) {
        fallbackIdCounter += 1;
      }
      id = fallbackIdCounter++;
    }
    seenIds.add(id);
    if (typeof id === 'number' && id >= fallbackIdCounter) {
      fallbackIdCounter = id + 1;
    }

    return {
      id,
      timestamp,
      level,
      message,
      source
    };
  }

  /**
   * Normalizes an array (or single item) of raw records, filtering out malformed entries.
   * @param {unknown} payload
   * @returns {Array<object>}
   */
  function normalizeBatch(payload) {
    const items = Array.isArray(payload) ? payload : [payload];
    const normalized = [];
    for (let i = 0; i < items.length; i++) {
      const item = normalizeLog(items[i]);
      if (item !== null) {
        normalized.push(item);
      }
    }
    return normalized;
  }

  function notifySubscribers(event) {
    subscribers.forEach((listener) => {
      try {
        listener(event);
      } catch (err) {
        console.error('[GeneratorAdapter] Subscriber error:', err);
      }
    });
  }

  function notifyStatus() {
    notifySubscribers({ type: 'status', status: getStatus() });
  }

  function handleIncomingInitial(rawLogs) {
    const logs = normalizeBatch(rawLogs);
    if (logs.length > 0) {
      notifySubscribers({ type: 'initial', logs });
    }
  }

  function handleIncomingBatch(rawPayload) {
    const logs = normalizeBatch(rawPayload);
    if (logs.length > 0) {
      notifySubscribers({ type: 'batch', logs });
    }
  }

  function disconnect() {
    if (externalUnsubscribe) {
      try {
        externalUnsubscribe();
      } catch (err) {
        console.warn('[GeneratorAdapter] Error during external unsubscribe:', err);
      }
      externalUnsubscribe = null;
    }

    if (activeController) {
      try {
        if (typeof activeController.stop === 'function') {
          activeController.stop();
        }
        if (typeof activeController.destroy === 'function') {
          activeController.destroy();
        }
      } catch (err) {
        console.warn('[GeneratorAdapter] Error stopping controller:', err);
      }
      activeController = null;
    }

    connected = false;
    streamState = 'idle';
    notifyStatus();
  }

  function connect() {
    // Ensure no duplicate active sources
    if (connected || activeController) {
      disconnect();
    }

    lastError = null;

    if (sourceMode === 'external') {
      const provider = getExternalProvider();
      if (!provider) {
        connected = false;
        streamState = 'unavailable';
        lastError = 'No external generator found on window.LogStreamGenerator.';
        capabilities = { canPause: false, canResume: false, canStop: false };
        notifyStatus();
        return false;
      }

      try {
        const controller = typeof provider === 'function'
          ? provider({
              initialCount,
              logsPerSecond,
              onInitialLogs: handleIncomingInitial,
              onLogBatch: handleIncomingBatch,
              onStatusChange: (extStatus) => {
                if (extStatus && typeof extStatus.state === 'string') {
                  streamState = extStatus.state;
                  notifyStatus();
                }
              }
            })
          : provider;

        if (!controller || typeof controller.start !== 'function') {
          throw new Error('External generator must expose a start() method.');
        }

        activeController = controller;
        capabilities = {
          canPause: typeof controller.pause === 'function',
          canResume: typeof controller.resume === 'function',
          canStop: typeof controller.stop === 'function'
        };

        // Subscribe if the external controller exposes subscribe(cb)
        if (typeof controller.subscribe === 'function') {
          const handler = (payload) => {
            handleIncomingBatch(payload);
          };
          const maybeUnsub = controller.subscribe(handler);
          externalUnsubscribe = typeof maybeUnsub === 'function'
            ? maybeUnsub
            : () => {
                if (typeof controller.unsubscribe === 'function') {
                  controller.unsubscribe(handler);
                }
              };
        }

        connected = true;
        streamState = 'idle';
        notifyStatus();
        return true;
      } catch (err) {
        connected = false;
        activeController = null;
        streamState = 'error';
        lastError = err instanceof Error ? err.message : String(err);
        capabilities = { canPause: false, canResume: false, canStop: false };
        notifyStatus();
        return false;
      }
    }

    // Local generator mode
    activeController = createLogGenerator({
      initialCount,
      logsPerSecond,
      onInitialLogs: handleIncomingInitial,
      onLogBatch: handleIncomingBatch,
      onStatusChange: (localStatus) => {
        if (localStatus && typeof localStatus.state === 'string') {
          streamState = localStatus.state;
          notifyStatus();
        }
      }
    });

    capabilities = { canPause: true, canResume: true, canStop: true };
    connected = true;
    streamState = 'idle';
    notifyStatus();
    return true;
  }

  function start() {
    if (!connected || !activeController) {
      const ok = connect();
      if (!ok) return false;
    }

    try {
      // Optional synchronous/async initial logs getter on external generators
      if (sourceMode === 'external' && typeof activeController.getInitialLogs === 'function') {
        const initData = activeController.getInitialLogs();
        if (Array.isArray(initData)) {
          handleIncomingInitial(initData);
        }
      }

      activeController.start();
      if (sourceMode === 'external') {
        streamState = 'running';
        notifyStatus();
      }
      return true;
    } catch (err) {
      streamState = 'error';
      lastError = err instanceof Error ? err.message : String(err);
      notifyStatus();
      return false;
    }
  }

  function pause() {
    if (!activeController) return false;
    if (!capabilities.canPause) {
      lastError = 'External generator does not support pause().';
      notifyStatus();
      return false;
    }
    activeController.pause();
    if (sourceMode === 'external') {
      streamState = 'paused';
      notifyStatus();
    }
    return true;
  }

  function resume() {
    if (!activeController) return false;
    if (!capabilities.canResume) {
      lastError = 'External generator does not support resume().';
      notifyStatus();
      return false;
    }
    activeController.resume();
    if (sourceMode === 'external') {
      streamState = 'running';
      notifyStatus();
    }
    return true;
  }

  function stop() {
    if (!activeController) return;
    if (typeof activeController.stop === 'function') {
      activeController.stop();
    }
    streamState = 'stopped';
    notifyStatus();
  }

  /**
   * Switches between 'local' and 'external' generator sources cleanly.
   * Stops the previous source, clears listeners, resets IDs/data, and starts the new source.
   * @param {'local' | 'external'} nextMode
   * @param {{ resetData?: boolean, autoStart?: boolean }} [opts]
   */
  function switchSource(nextMode, opts = {}) {
    const resetData = opts.resetData !== false;
    const autoStart = opts.autoStart !== false;

    if (nextMode === 'external' && !isExternalAvailable()) {
      lastError = 'External generator unavailable (window.LogStreamGenerator not detected). Staying on local generator.';
      notifyStatus();
      return { switched: false, reason: 'external_unavailable' };
    }

    disconnect();

    if (resetData) {
      seenIds.clear();
      fallbackIdCounter = 1;
      malformedCount = 0;
      notifySubscribers({ type: 'reset' });
    }

    sourceMode = nextMode === 'external' ? 'external' : 'local';
    const ok = connect();
    if (ok && autoStart) {
      start();
    }
    return { switched: ok, sourceMode };
  }

  function setExternalGenerator(ext) {
    customExternal = ext || null;
    notifyStatus();
  }

  function subscribe(listener) {
    if (typeof listener === 'function') {
      subscribers.add(listener);
    }
    return () => unsubscribe(listener);
  }

  function unsubscribe(listener) {
    subscribers.delete(listener);
  }

  function getStatus() {
    return {
      sourceMode,
      state: streamState,
      connected,
      externalAvailable: isExternalAvailable(),
      capabilities: { ...capabilities },
      malformedCount,
      lastError
    };
  }

  return {
    connect,
    disconnect,
    start,
    pause,
    resume,
    stop,
    switchSource,
    setExternalGenerator,
    subscribe,
    unsubscribe,
    normalizeLog,
    getStatus,
    isExternalAvailable
  };
}
