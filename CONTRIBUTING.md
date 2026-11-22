# Contributing

Use the [local quick start](README.md), synthetic fixture and private browser contexts for development. Real archive data and history exports stay outside Git. Check `npm test`, `npm run build` and the browser flow before submitting changes.

## Worked change — a chart indicator

Add the calculation beside `indicators` in `src/data.ts`. Consume the elapsed chart series and expose insufficient warmup. Extend the locally stored preference type with a default for existing users. Add the series in `Chart.tsx` and a labeled control in the workspace indicator panel. Verify a partial weekly candle on both sides of the Monday boundary. Test the rendered control and rotate a chart with a saved drawing. Update [workspace behavior](docs/workspace.md) and [Unreleased](CHANGELOG.md).

For a cross-repo candle change, first edit the canonical proto in the adjacent server checkout. Regenerate its Go binding, run `npm run generate` here, then `npm run check:contract`. Exercise a known Go-encoded value above JavaScript's safe-integer limit with the [wire test](tests/browser/wire.spec.ts). Commit each repository's own source and generated artifacts locally. Independent builds consume the checked-in outputs.
