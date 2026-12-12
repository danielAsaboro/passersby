# Performance: a 10,000-message thread

The chat thread used to render every message into the DOM. It is now virtualized with [`react-virtuoso`](https://github.com/petyosi/react-virtuoso): only the rows near the viewport exist, so a 10,000-message chat costs about what a 20-message one does.

## Results

10,000 messages, median of 3 runs each. Before is commit `4852185` (plain list); after is the virtualized thread. Both were measured by the same script on the same machine.

**Machine:** Apple M3 Pro, 36 GB, macOS 27.2.1, Chromium 160.0.8195.19 (Playwright headless shell), 1440×900 viewport, DPR 1, no CPU throttling.

| Metric | Before | After | How measured |
| --- | --- | --- | --- |
| Cold load to 10k thread painted | 1,742 ms | 202 ms | Navigation start → last message in the DOM → next paint (`?seed=10000`) |
| Render 10k into an open chat | 1,095 ms | 77 ms | One store update (`synthetic.seed`) → last message in the DOM → next paint |
| DOM elements | 20,063 | 132 | `document.getElementsByTagName('*').length` |
| DOM nodes (incl. text) | 50,117 | 257 | CDP `Performance.getMetrics` → `Nodes` |
| JS heap after GC | 9.9 MB | 5.9 MB | CDP `HeapProfiler.collectGarbage`, then `JSHeapUsedSize` |
| Scroll frame time p50 / p95 | 16.7 / 17.4 ms | 16.7 / 17.4 ms | `requestAnimationFrame` deltas while scrolling top → bottom, 300 px per frame (~570,000 px, ~1,900 frames) |
| Scroll worst frame | 146 ms | 26 ms | Same run, max delta |
| Scroll dropped frames | 11 (0.6%) | 1 (0.1%) | Same run: Σ(round(delta / 16.7 ms) − 1) |
| Append one message (p50 / max of 20) | 339 / 658 ms | 35 / 37 ms | `synthetic.receive` → the message in the DOM → next paint, at the bottom of a 10k thread |
| Sticks to bottom on new message | yes | yes | 600 ms after the appends, distance from the bottom < 4 px |
| Stays put when scrolled up | yes | yes | Scrolled 3,000 px up, one message arrives, `scrollTop` unchanged |
| Thread DOM mutations from 100 log lines + 100 lobby updates | 0 | 0 | `MutationObserver` on the thread subtree |
| Production JS (gzip) | 189.4 kB | 210.0 kB | `vite build`, main chunk |

Raw runs: [`perf/before.json`](../perf/before.json), [`perf/after.json`](../perf/after.json).

**Reading it.** Scrolling a static 10k DOM was already smooth at p50/p95, since Chromium scrolls it on the compositor. The win is in the tail: the before run has a handful of 100 to 180 ms hitches as raster catches up, and the after run has one frame over budget. The large wins are everywhere React has to touch the list: loading, bulk updates and every new message. Before, a new message cost a third of a second at 10k messages and grew with the chat; now it costs two frames whatever the length. The price is 20.6 kB gzip of library.

**Re-renders.** `test/ui/chat.test.tsx` wraps the thread in a React `Profiler` and asserts the exact commit counts: 50 log lines and 50 lobby updates cause **zero** thread commits. Each new message causes exactly two: one for the store change, and one when Virtuoso places the new row. The browser run backs this up with zero DOM mutations.

## Rerun it

```sh
npm run perf                                     # build with VITE_PERF=1, then measure; writes perf/latest.json
node scripts/perf.mjs --label x --runs 5 --n 20000 --headed
```

`npm run perf` makes a production build into `dist-perf/` with `VITE_PERF=1`, serves it with `vite preview`, and drives Chromium with Playwright. The flag compiles in the `?seed=N` hook. A normal `npm run build` leaves it out: the check is a compile-time constant, and the synthetic data code is tree-shaken away. In dev (`npm run dev`), `/?seed=10000#/chat` opens the same offline 10k chat. It goes through the store's own event handlers (`synthetic` in `src/p2p/store.ts`), not through `setState` from a component, and no relay socket is opened.

To measure an older commit with the same script, build that commit's `dist-perf/` (for example in a `git worktree`) and run `node scripts/perf.mjs --label before`.

## Choosing the library

| | `@tanstack/react-virtual` 3.14 | `react-virtuoso` 4.18 |
| --- | --- | --- |
| License | MIT | MIT. The separate `@virtuoso.dev/message-list` is commercial, and is not used here |
| Size (gzip, minified) | ~12 kB alone (esbuild, React external), headless | +20.6 kB in this build |
| Variable row heights | Yes, via `measureElement` and a size estimate | Yes, measured automatically with `ResizeObserver` |
| Start at the newest message | Hand-rolled (`scrollToIndex` after measuring) | `initialTopMostItemIndex={{ index: 'LAST', align: 'end' }}` |
| Stick to bottom only when at bottom | Hand-rolled | `followOutput` + `atBottomThreshold` |
| Rows growing above the viewport | Has `shouldAdjustScrollPositionOnItemSizeChange`; chat-style reverse lists are a long-running pain point in its issues | Handled internally |
| jsdom tests | Needs a mocked element rect | `VirtuosoMockContext` |

Both are actively maintained. TanStack is a bit over half the size, but every chat behaviour (open at the bottom, follow only when pinned, keep position while rows are measured) would be our own code, which is exactly the code that tends to jitter. Virtuoso ships those behaviours and tests them across many chat UIs, so Passersby uses it and pays the 20 kB.

## What changed with virtualization

- **Spacing is padding, not margin.** Virtuoso measures each row's box, and a child's margin collapsing out of that box makes row heights wrong. Bubble spacing moved to `padding-top`.
- **The typing dots are the last row**, not a footer. That way `followOutput` keeps them in view exactly as it does a message, including when a message and new dots land in the same update.
- **New messages jump into view rather than glide.** A smooth scroll reports "not at the bottom" until it lands, which broke stick-to-bottom for back-to-back updates. It also never caught up when a long history arrived at once. The bubble's pop-in animation still plays, but only for a message that has just arrived, not for rows scrolled back into view.
- **Accessibility.** Virtualized rows enter and leave the DOM as you scroll, and an `aria-live` region there would read old messages aloud again. The visible list is now a labelled region ("Conversation"). New messages are announced from a visually hidden `role="log"` ("New messages") that holds the last five arrivals as "Stranger: …" / "You: …". History that lands in bulk isn't announced. Both behaviours are covered by tests.

## Also found

The baseline run turned up a layout bug: the chat pane's grid row was sized by its content, so once a conversation outgrew the window, the pane grew past it inside an `overflow: hidden` body. The composer slid off screen and the thread could not scroll. Fixed in `4d229f2`, before the baseline was taken.

## Caveats

- One fast machine, headless Chromium, no CPU throttling. Slower hardware should widen the gap, but that is not measured here.
- Frame times come from `requestAnimationFrame` deltas. They show main-thread frame production, not compositor-only frames. A DevTools trace would split the work into raster and composite.
- The heap figure is the whole page, not just the thread.
