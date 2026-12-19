# LOGSTREAM 50K (LITE) — Zero-Jank Virtualized Terminal

**Competition:** Script Wars — Open Code  
**Checkpoints:**
1. **Virtualized List & Hard DOM Cap (100 pts)** — 50,000 initial logs + 25 logs/sec live stream with `document.querySelectorAll('.log-row').length <= 60`.
2. **Sticky Auto-Scroll, Filtering & Jump-to-Match (100 pts)** — User-vs-programmatic scroll detection, multi-select severity filtering, keyword/regex search highlighting, and Next/Prev Match navigation across filtered datasets.

---

## 1. Project Overview

LOGSTREAM 50K (LITE) is a zero-dependency, browser-based log monitoring terminal built with **HTML5**, **CSS3**, and **Vanilla ES6+ JavaScript**. It ingests **50,000 initial server logs** and streams **25 new logs per second** at 60fps by rendering only the visible slice inside a fixed-height windowed viewport using a reusable DOM row pool strictly capped at **60 `.log-row` elements**.

## 2. Features

- **Manual Windowed Virtualization:** Fixed `28px` row height, dynamic visible range + overscan, full-height spacer, and GPU-composited `translate3d` positioning.
- **Hard 60-Node DOM Cap:** Enforced in `js/virtual-scroll.js` via `MAX_RENDERED_ROWS = 60`, dynamic overscan budgeting, `ResizeObserver`, and viewport `maxHeight` clamping for zoom-out protection.
- **External Generator Compatibility:** Decoupled `js/generator-adapter.js` supports both the local generator and evaluator-provided `window.LogStreamGenerator` implementations.
- **Sticky Auto-Scroll:** Automatically tracks the latest logs at the bottom, pauses immediately when the user scrolls upward, and reveals a **Jump to Latest** button.
- **Multi-Select Severity Filtering:** Toggle `INFO`, `WARN`, `ERROR`, and `DEBUG` on the underlying data model, with **Reset Filters** and incremental streaming updates.
- **Keyword & Regex Search + Match Navigation:** Case-insensitive search, safe `<mark class="search-highlight">` DOM highlighting, optional Regex mode with validation, and **Next Match / Previous Match** navigation across the filtered dataset.
- **Pause / Resume & Live Telemetry:** Real-time **TOTAL LOGS**, **FILTERED COUNT**, and **ACTIVE DOM NODES** cards plus visible range readouts.

## 3. Technology Stack

- **HTML5** (semantic layout, ARIA live regions)
- **CSS3** (custom properties, CSS Grid/Flexbox, `contain: strict`, responsive breakpoints)
- **Vanilla JavaScript ES6+ Modules** (`requestAnimationFrame`, `ResizeObserver`, `DocumentFragment`, `Intl.NumberFormat`, `Set`)
- Zero frameworks, zero external virtualization libraries, zero build tools required.

## 4. Project Structure

```text
LOGSTREAM-50K/
├── index.html
├── css/
│   ├── style.css
│   ├── components.css
│   └── responsive.css
├── js/
│   ├── app.js
│   ├── generator.js
│   ├── generator-adapter.js
│   ├── virtual-scroll.js
│   ├── log-filter.js
│   ├── log-search.js
│   ├── auto-scroll.js
│   ├── statistics.js
│   └── utils.js
├── assets/
│   └── favicon.svg
├── tests/
│   ├── external-generator-fixture.js
│   └── run-tests.mjs
├── screenshots/
│   ├── 01-dashboard-live.png
│   ├── 02-autoscroll-paused.png
│   └── 03-error-filter-search-highlights.png
├── README.md
├── vercel.json
└── .gitignore
```

## 5. Local Setup Instructions

Because the application uses native ES modules (`<script type="module">`), serve the directory over HTTP rather than `file://`:

```bash
# Option 1: Python 3
python -m http.server 8799

# Option 2: Node.js
npx serve . -p 8799
```

Then open `http://localhost:8799/` in any modern browser.

## 6. Generator Architecture

`js/generator.js` exports `createLogGenerator({ initialCount, logsPerSecond, onInitialLogs, onLogBatch, onStatusChange })`. It is a pure data producer with zero DOM access. It generates 50,000 initial records with realistic timestamps, unique monotonic IDs, sources, and `INFO`/`WARN`/`ERROR`/`DEBUG` distributions, then emits 25 records every 1000ms. It exposes `start()`, `pause()`, `resume()`, `stop()`, `destroy()`, and `getStatus()`.

## 7. External Generator Integration

`js/generator-adapter.js` is the **sole integration boundary** between log sources and the UI/virtualization layers.

### Integration Contract

An external generator can be provided via `window.LogStreamGenerator` (as an object or factory function) or injected into `createGeneratorAdapter({ externalGenerator })`:

```js
window.LogStreamGenerator = {
  getInitialLogs() { /* optional: return initial array */ },
  subscribe(callback) { /* register batch listener; return unsubscribe fn */ },
  unsubscribe(callback) { /* optional if subscribe returns unsub fn */ },
  start() { /* begin streaming */ },
  pause() { /* optional: pause stream */ },
  resume() { /* optional: resume stream */ },
  stop() { /* stop stream & clear timers */ }
};
```

### Normalization & Safety

`normalizeLog(raw)` in `js/generator-adapter.js` accepts common variations:
- `level` / `severity` / `type` → normalized to `INFO | WARN | ERROR | DEBUG`
- `message` / `text` / `msg` → coerced to string (never parsed as HTML)
- `timestamp` / `time` / `ts` / `date` → string, epoch ms, or `Date` → ISO-8601
- `source` / `service` / `origin` / `logger` → defaults to `EXTERNAL` / `SERVER`
- Missing or duplicate IDs are safely assigned unique monotonic IDs; malformed non-object records are counted and skipped without crashing.

When switching between `LOCAL GENERATOR` and `EXTERNAL GENERATOR` via the header **Source** selector (`switchSource()`), the adapter stops and disconnects the previous source, removes all listeners, resets IDs/data, and starts the new source so two generators never run simultaneously.

*Note: External compatibility was verified against our `tests/external-generator-fixture.js` test fixture in Node; it has not yet been tested against the evaluator's actual external generator file.*

## 8. Virtualization Architecture & 9. DOM Cap Enforcement

`js/virtual-scroll.js` implements **Approach A: Fixed Pool of Reusable DOM Rows** (`rowPool`), strictly capped at `MAX_RENDERED_ROWS = 60` with fixed `ROW_HEIGHT = 28` px.

---

## REQUIRED COMPETITION QUESTION 01

> *"Show me how you update `.log-row` elements on scroll. Are you reusing a fixed pool of nodes or re-rendering the visible slice, and how do you guarantee it never goes above 60 nodes even if I zoom out?"*

### Approach Used
We use **Approach A: Fixed Pool of Reusable DOM Rows** (`rowPool` in `js/virtual-scroll.js`). Row elements are created lazily once via `createRowElement()` (up to at most 60) and reused across scrolls by updating their cached child spans (`_refs.idxSpan`, `_refs.timeSpan`, `_refs.levelSpan`, `_refs.sourceSpan`, `_refs.msgSpan`). Only the currently visible slice (`neededCount <= 60`) is attached inside `#virtual-content` at any time.

### Scroll Handling & Visible Range Calculation
A passive scroll listener (`viewportEl.addEventListener('scroll', handleScroll, { passive: true })`) calls `scheduleRender()`, which coalesces updates into a single `requestAnimationFrame(renderNow)` callback. Inside `renderNow()`, `getVisibleRange()` computes `start`, `end`, and `offset` while dynamically budgeting `overscan` so `maxVisibleRows + overscan * 2` never exceeds `MAX_RENDERED_ROWS`:

```js
// js/virtual-scroll.js
export const ROW_HEIGHT = 28;
export const MAX_RENDERED_ROWS = 60;
const DEFAULT_OVERSCAN = 4;

export function getVisibleRange(
  scrollTop,
  viewportHeight,
  rowHeight,
  totalCount,
  overscan = DEFAULT_OVERSCAN
) {
  if (totalCount <= 0 || viewportHeight <= 0 || rowHeight <= 0) {
    return { start: 0, end: 0, offset: 0 };
  }

  const maxVisibleRows = Math.ceil(viewportHeight / rowHeight);
  const maxOverscanBudget = Math.max(0, Math.floor((MAX_RENDERED_ROWS - maxVisibleRows) / 2));
  const safeOverscan = Math.min(overscan, maxOverscanBudget);

  const rawStart = Math.floor(scrollTop / rowHeight) - safeOverscan;
  const start = Math.max(0, Math.min(rawStart, Math.max(0, totalCount - 1)));

  const desiredCount = Math.min(MAX_RENDERED_ROWS, maxVisibleRows + safeOverscan * 2);
  const end = Math.min(totalCount, start + desiredCount);
  const clampedEnd = Math.min(end, start + MAX_RENDERED_ROWS);

  return { start, end: clampedEnd, offset: start * rowHeight };
}
```

### Spacer Positioning & Row Reuse
`setItems()` updates `#virtual-spacer` height (`items.length * ROW_HEIGHT`) synchronously, and `renderNow()` positions `#virtual-content` using GPU-composited `transform: translate3d(0, ${range.offset}px, 0)` and updates the pooled rows via `updateRowData(row, items[filteredIndex], filteredIndex)`.

### Zoom-Out & Resize Guarantee
1. **Viewport Max-Height Clamp:** `createVirtualScroll()` sets `viewportEl.style.maxHeight = (MAX_RENDERED_ROWS - DEFAULT_OVERSCAN * 2) * ROW_HEIGHT + 'px'` (`1456px`, i.e. 52 visible rows + 8 overscan = 60 max). Even if the user zooms out to 25% on a 4K monitor, the scrollable viewport never grows taller than 52 rows, while still scrolling through all 50,000+ records.
2. **ResizeObserver:** Observes `viewportEl` and triggers `scheduleRender()` on any resize or zoom change.
3. **Hard Clamp & Assertion:** `neededCount = Math.min(MAX_RENDERED_ROWS, range.end - range.start)` trims any excess children and asserts `contentEl.querySelectorAll('.log-row').length <= MAX_RENDERED_ROWS`.

---

## 10. Streaming Mechanism & 11. Auto-Scroll Implementation

Incoming batches of 25 logs/sec are appended to `allLogs`, incrementally filtered via `logFilter.appendMatching()` (avoiding full-array re-scans on every tick), and painted once per `requestAnimationFrame`.

---

## REQUIRED COMPETITION QUESTION 02

> *"While 25 new logs are coming in every second, how does your code know the difference between me scrolling up and your own auto-scroll? Also, how does 'Next Match' figure out the exact `scrollTop` when a level filter is turned on?"*

### Part A: Distinguishing User Scroll from Programmatic Auto-Scroll
In `js/auto-scroll.js`, `createAutoScroll()` uses two complementary mechanisms:

1. **Programmatic Scroll Guard (`programmaticDepth`):** Every programmatic scroll (`scrollToBottom()`, `scrollToPosition()`, `jumpToLatest()`) goes through `performProgrammaticScroll(targetTop, reason)`, which increments `programmaticDepth`, sets `viewportEl.scrollTop = clampedTop`, and decrements `programmaticDepth` on the next `requestAnimationFrame`. Inside `handleScroll()`, if `programmaticDepth > 0`, the scroll event is ignored so auto-scroll and match navigation never disable sticky mode.
2. **Immediate User Intent + Bottom Tolerance:** `wheel` (`deltaY < 0`) and `keydown` (`ArrowUp`, `PageUp`, `Home`) immediately disable `isSticky` when the user scrolls up, and `handleScroll()` checks `isAtBottom()` (`scrollHeight - scrollTop - clientHeight <= 16`) when `programmaticDepth === 0` to pause sticky mode on upward scroll or restore it if the user scrolls back to the bottom.

```js
// js/auto-scroll.js
function performProgrammaticScroll(targetTop, _reason = 'auto-scroll') {
  const maxTop = Math.max(0, viewportEl.scrollHeight - viewportEl.clientHeight);
  const clampedTop = Math.max(0, Math.min(targetTop, maxTop));

  programmaticDepth += 1;
  viewportEl.scrollTop = clampedTop;

  requestAnimationFrame(() => {
    programmaticDepth = Math.max(0, programmaticDepth - 1);
  });
}

function handleScroll() {
  if (programmaticDepth > 0) return;

  const atBottom = isAtBottom();
  if (!atBottom && isSticky) {
    setSticky(false);
  } else if (atBottom && !isSticky) {
    setSticky(true);
  }
}
```

### Part B: Exact `scrollTop` Calculation in "Next Match" with Active Level Filters
1. **Filtered Dataset & Original Index Mapping:** `logFilter.applyFilters(allLogs, searchState.predicate)` in `js/log-filter.js` builds `filteredLogs` (containing only records matching both active severity toggles and the search predicate) alongside `originalIndices` (mapping each filtered index back to its original `allLogs` index).
2. **Match Indices on Filtered Data:** `logSearch.rebuildMatches(filteredLogs)` in `js/log-search.js` records `matchIndices` as indices within **`filteredLogs`** (never the unfiltered `allLogs` array).
3. **Target `scrollTop` Calculation:** When **Next Match** (`logSearch.nextMatch()`) or **Previous Match** (`logSearch.prevMatch()`) is clicked, `navigateToMatch()` in `js/app.js` uses `filteredIndex` (the index inside `filteredLogs`) multiplied by `ROW_HEIGHT` (`28px`), centered in the viewport:

```js
// js/app.js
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
}
```

Because `scrollToPosition(centeredTop, 'search-nav')` uses `performProgrammaticScroll`, it disables sticky auto-scroll intentionally (so incoming logs don't yank the user away from the match) and renders the target row highlighted with `.is-active-match`.

---

## 12. Filtering, 13. Search, 14. Match Navigation, 15. Performance, 16. Security

- **Performance:** `requestAnimationFrame` render coalescing, passive scroll listeners, 120ms debounced search input, incremental batch filtering (`appendMatching`), `contain: strict` on `.terminal-viewport`, and zero `innerHTML` usage.
- **Security:** All log messages, sources, timestamps, and search highlights are rendered strictly via `textContent`, `document.createTextNode`, and `document.createElement('mark')`. Untrusted log strings can never execute HTML or scripts.

## 17. Testing & Validation Results

Verified via reproducible Node unit/integration tests (`node tests/run-tests.mjs` — **6/6 tests passed**) and live browser QA at `http://localhost:8799/`:

- **TEST A & B (Initial 50k + 25/sec):** Loaded `50,050` logs immediately and streamed `+50` logs over a 2.0s window (`58,300 -> 58,350`, 25 logs/sec).
- **TEST C & D (DOM Cap & Virtualization):** `.log-row` count remained `22–28` across top, middle, and bottom scroll positions (never exceeding `60`). `.virtual-spacer` height matched `filteredCount * 28`.
- **TEST E (Auto-Scroll):** `Auto-scroll: ON` at bottom; scrolling up paused auto-scroll and revealed **Jump to Latest**; clicking it returned to bottom and restored `Auto-scroll: ON`.
- **TEST F (Severity Filtering):** Filtering to `ERROR` only reduced count to `5,504 / 55,050` (~10%) with all visible rows `data-level="ERROR"`; **Reset Filters** restored all 4 levels.
- **TEST G & H (Search & Match Navigation):** `ERROR` + `Gateway` showed `2,836` matches with `<mark class="search-highlight">` highlights; `Cache` showed `8,760` matches and **Next / Prev Match** navigated `1 / 8,760` ↔ `2 / 8,760` with `22` DOM rows. Invalid regex `[` displayed `#search-error-bar`.
- **TEST I (Pause / Resume):** **Pause Stream** froze total logs at `55,350`; **Resume Stream** resumed live increments.
- **TEST J (External Generator Fixture):** Verified via `node tests/run-tests.mjs` against `tests/external-generator-fixture.js` (50,000 initial records, 25 logs/sec default, plus `?fixtureMode=fast` option) and a mock malformed-record generator (`severity`, `text`, numeric `timestamp`, malformed records, duplicate IDs, and `stop()` on source switch). *Note: Compatibility with the evaluator's actual external generator file has not been tested.*
- **Console Errors:** `0` console errors observed during live browser testing.

## 18. Screenshot Evidence

### Full Dashboard (Live Streaming Mode)
![Full dashboard in live mode](./screenshots/01-dashboard-live.png)

### Auto-Scroll Paused with "Jump to Latest"
![Auto-scroll paused with Jump to Latest](./screenshots/02-autoscroll-paused.png)

### ERROR Severity Filter + Keyword Search Highlights
![ERROR filter and keyword search highlights](./screenshots/03-error-filter-search-highlights.png)

## 19. Deployment Instructions (Vercel)

This project is a static ES6+ web application with relative paths (`./css/...`, `./js/...`, `./assets/...`), zero build steps, and a preconfigured [`vercel.json`](./vercel.json).

### Deploy Manually to Vercel (CLI)
```bash
npm i -g vercel
vercel --prod
```
When prompted, keep the project root as `.` with **No Framework** and **No Build Command** (handled automatically by `vercel.json`).

### Deploy Manually via Vercel Dashboard
1. Push this repository to GitHub/GitLab/Bitbucket.
2. Go to [vercel.com/new](https://vercel.com/new) and import the repository.
3. Leave **Framework Preset** as **Other** and **Output Directory** as `.` (or default), then click **Deploy**.
