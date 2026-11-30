# Orunara web

A local trading practice desk for phones, tablets and desktops. Play an anonymous historical chart, wait, draw a setup and step through verified candles. The browser simulates orders, charges modeled fees and records results in IndexedDB. Data ingestion and scenario preparation live in the independent `orunara-server` repository.

## Open the fixture

Use Node 22.16 and npm 10 or compatible newer Node 22 tooling. From the directory containing the two checkouts:

```sh
cd orunara-server
./ops/start.sh
cd ../orunara-web
npm ci
npm run dev
```

Open **http://127.0.0.1:5173**. Choose **Open chart**. The fixture is synthetic and uses the same Garage, catalog, API and engine as a private real scenario. Choose **Long** or **Short** to enter immediately, or **Order details** to plan a selected-level order. Drag the stop and target labels on the chart. Advance with **Step 1 bar**. **End session** settles the position. Open **History** to review the result. Refreshing a study restores the same cursor. History reopens unfinished studies. Stop Vite with Ctrl+C and rerun `npm run dev` on the same origin to return.

## Independent build and checks

```sh
cd orunara-web
npm ci
npm test
npm run build
```

The static site is in `dist/` and includes local fonts and generated bindings. A build needs no backend. Serve this directory over HTTP(S), with SPA fallback to `index.html`. For browser checks, keep the fixture API and Vite dev server running, then run:

```sh
npx playwright install --with-deps chromium
npm run e2e
```

The browser suite uses Chromium and local source modules for inspecting saved evidence. Its default base URL is the dev origin above. The optional real-chart check runs when `ORUNARA_REAL_CHECK=1` and the server has a ready bounded BTC sample.

## Connect from another device or API

For LAN play, substitute the host's reserved LAN IP in `npm run dev -- --host 192.168.1.40`. Visit `http://192.168.1.40:5173` on the phone or tablet. Keep the address and port stable. The default Vite proxy sends `/api` to `127.0.0.1:8080` on the server host. Set `ORUNARA_API=http://127.0.0.1:8082` when running a separate native backend. Real scenarios use the same URL and become selectable after the server operator bootstraps them.

For a separate static host, build with `VITE_API_BASE=https://api.example.invalid/api npm run build` using the actual reachable HTTPS endpoint. Configure the API's allowed frontend origin. A public HTTPS origin needs routable HTTPS service. The operations guide in the server checkout includes a same-origin Caddy configuration.

Read the [documentation index](docs/README.md), [verification record](docs/verification.md), [contributor guide](CONTRIBUTING.md) and [license](LICENSE).
