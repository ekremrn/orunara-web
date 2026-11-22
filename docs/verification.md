# Browser release checks

Tested with Node 22.16, Vite 6.3.5, TypeScript 5.8.3 and Playwright Chromium 1.52 on Linux ARM64. `npm ci`, `npm run build`, `npm test` and `npm run check:contract` are the independent build and compatibility checks.

A clean checkout passed 15 unit tests and 10 applicable fixture browser checks across three Chromium profiles. The build produced a portable `dist/` directory. Served from that directory, Chromium opened a synthetic chart and filled a setup. The real-data browser check used the separately hydrated local catalog.

## First run and replay

The local Garage fixture supplied the data for the [session flow](../tests/browser/session.spec.ts). A fresh browser opened Home → Play Random, switched from 10:15 to a 1h chart while retaining 10:15, advanced to 11:15, opened a 1m chart, confirmed a two-target market setup, advanced one minute, moved the stop, closed half, refreshed, resumed and finished. The saved fills were entry, manual half close and settlement of the residual. In an observed synthetic session `0ba2eb75022aa32f4c9a5c84`, net R was **−0.153793**. The expected result is calculated from that session's actual entry/close prices and both sides' modeled fees.

My Stats counted one trade. Stepping the read-only replay left its stored revision unchanged. The [catalog flow](../tests/browser/catalog.spec.ts) clamped a five-week step exactly to the Arcade endpoint, exhausted all distinct fixture episodes, imported the history at another origin and replayed it with API requests blocked. Repeating the import added zero attempts. A separate opt-in test played the verified BTCUSDT sample. The suites also cover same-minute ambiguity, entry gaps, batch equivalence, migration, stale tabs, invalid imports, empty samples and drawdown. The numerical golden example returns **+1.44925R**.

## Devices and visual inspection

Chromium profiles covered 390 × 844 phone portrait, 1024 × 768 tablet landscape and 1360 × 850 desktop. Phone and tablet dispatched actual emulated touch events for pan, two-finger pinch, trend-line placement and stop/target dragging. The tests check saved level changes and a stable decision clock. Phone rotation preserved the two-target draft. Precision inputs and keyboard activation confirmed a setup. The local result, chart and gesture renders were inspected. The chart footer includes attribution and the labeled line styles distinguish stop, entry and targets.

Using the rendered stylesheet colors, primary text on canvas measured 12.45:1. Secondary text and brass on the chart measured 6.34:1 and 6.18:1. Up and down on the chart measured 7.59:1 and 5.00:1. The primary action's foreground/background measured 9.02:1.

The touch checks assert that pan and pinch change the visible time range and that dragging each handle persists its new price. A keyboard-only Practice setup used Tab and Enter. With a simulated gap in the published coverage, the position stayed open at the last verified minute and continued after the test extended coverage.

Physical touch hardware and native mobile Safari were unavailable. For manual validation on the home LAN:

- On iPhone Safari, open a chart, place both entry and stop by touch, use a precision input with the keyboard open, dismiss the sheet, rotate and resume. Check the safe-area inset and whether zoom interferes with numeric entry.
- On iPadOS Safari in landscape, pan, pinch, drag a target and switch intervals with an open position. Verify the side panel and chart retain their working state.
- On Android Chrome, repeat the partial-close/reload flow, then export and import history on another origin. Confirm the system file picker, keyboard and storage-pressure messaging.

Browser-generated test screenshots stay in ignored local test output. Only synthetic data is appropriate for shareable screenshots.
