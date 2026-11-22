# Browser contributor map

- Run `npm ci`, `npm test` and `npm run build` here. Run `npm run e2e` against the local fixture and Vite. [Setup and versions](README.md)
- `src/engine.ts` owns fill ordering, canonical prices, frozen risk, quantity allocation and settlement. For a same-minute rule change, update [simulation math](docs/simulation.md), mirror every golden case in [engine tests](tests/engine.test.ts), version the rule, preserve old snapshots in [history](docs/history.md), and add an [Unreleased entry](CHANGELOG.md).
- `Workspace.tsx` owns the close-boundary cursor and ordered decisions. `Chart.tsx` owns Lightweight Charts, pointer capture and anonymous presentation. Only elapsed bars feed indicators, scales and drawings. Interval changes preserve time. [Clock and touch](docs/workspace.md)
- `records.ts` owns IndexedDB schema upgrades, cross-tab revision checks, atomic event/cursor commits, origin-local seen episodes and replay evidence. Test migrations, conflicts and failed imports in [record tests](tests/records.test.ts). Replays must leave attempt revisions unchanged.
- `api.ts` owns range requests and wire conversion. The sibling server owns the canonical proto. Use `npm run generate` and `npm run check:contract`. Do not hand-edit `src/generated/`. Build this checkout independently afterwards.
- Use [visual tokens](docs/design.md), English controls and source notices. Test precision inputs, touch drags and rotation with [browser checks](tests/browser/session.spec.ts). Update the relevant guide and changelog alongside observable changes.
