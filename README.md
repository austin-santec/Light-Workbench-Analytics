# Light Workbench Analytics

A browser-based analytics design foundation for Light Workbench. Milestones 0–2 retain the Claude dashboard and establish an independent synthetic FastAPI foundation. Milestone 3 adds an offline-tested, opt-in SQL Server reporting adapter; approved bounded diagnostics now cover run/configuration timing, channel and replacement activity, R06 saved-recommendation linkage, Q02 first-observation channel failure rate, current unit status, and unit lookup. The frontend still runs independently using its own fixtures and switches only approved views to connected test-database data. No authentication, final production metrics, hardware integration, or hosting is implemented.

## Run locally

Use Node.js 22.12+ (validated with 24.22.1) and npm. In this existing folder, whose spelling **Analightics** is intentional:

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the Local URL printed by Vite, normally <http://127.0.0.1:5173/>. `npm.cmd` avoids Windows PowerShell's script execution-policy restriction; `npm` works in other shells. The app shows only live test-database data. With the backend off, reporting off, or a database error, each page says so (with the sanitized error code where there is one) and offers Retry; it never substitutes synthetic data. The browser checks run without a backend against a mocked API with synthetic fixtures.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
npm.cmd run preview
```

For browser checks, keep the dev server running in a second terminal:

```powershell
npm.cmd run test:browser
```

The browser check uses installed Microsoft Edge through `playwright-core`; it does not download a browser. Other environments can set `BROWSER_PATH` to a compatible Chromium executable. `BASE_URL` overrides the test URL; `QA_OUTPUT` overrides ignored `.local/qa/` for screenshots/results. The suite includes keyboard/contrast checks plus isolated delayed/failed imports to verify loading and reload recovery.

## Share on the local network

Owner decision 2026-12-03: coworkers on the same local network may use the app, including the Query console. With the backend running, start the sharing server instead of (or alongside) the dev server:

```powershell
npm.cmd run share
```

It builds the app and serves only the built `dist/` folder on port **4173** on every network interface (`--strictPort`: it stops rather than moving to another port if 4173 is taken). Send the **Network** URL it prints, or `http://<this PC's name>:4173/`. Visitors' browsers load the page from this PC; `/api` requests are forwarded to the backend, which stays on `127.0.0.1:8000`, so nobody else connects to the backend or SQL Server directly. Project files are not served: any other path returns the app page.

- Works only while this PC, the backend and the sharing server are running. Stop sharing with Ctrl+C.
- No login: anyone on the network with the link can see all data and run read-only Query console statements (same row cap, timeout and statement checks).
- Windows Firewall must allow inbound TCP 4173 on the **Private** profile. On this PC the existing "Node.js JavaScript Runtime" Private-profile rule already allows it; otherwise run once in an administrator PowerShell: `New-NetFirewallRule -DisplayName "Light Workbench Analytics share (4173)" -Direction Inbound -Protocol TCP -LocalPort 4173 -Profile Private -Action Allow`.
- After pulling frontend changes, restart `npm.cmd run share` so it rebuilds.

## Backend (independent local process)

Use conventional **64-bit Python 3.12+** (validated with CPython 3.14.7 x64). Keep its environment separate from the production application's Python. From the repository root in Windows PowerShell:

```powershell
# Select an installed 64-bit interpreter; substitute another 3.12+ version if needed.
py -0p
py -3.14 -m venv backend/.venv
Set-Location backend
.venv\Scripts\python.exe -m pip install -e ".[dev]" -c requirements-dev.lock
.venv\Scripts\python.exe -m app
```

Open <http://127.0.0.1:8000/docs> for interactive API documentation; <http://127.0.0.1:8000/openapi.json> is the machine-readable contract. Swagger's UI loads its standard assets from a public CDN; JSON endpoints and in-process tests do not require that CDN. Stop with Ctrl+C.

To show the live run-activity card, start the backend from `backend/` in the terminal that already contains the owner-approved local reporting settings, then start Vite from the repository root in a second terminal:

```powershell
# Settings terminal, from backend/
.venv\Scripts\python.exe -m app

# Second terminal, from the repository root
npm.cmd run dev
```

Vite proxies only `/api` requests to `http://127.0.0.1:8000`; the browser never connects to SQL Server and no CORS change is needed. Reporting remains disabled by default. The card fetches on load and Run purpose changes, and has a manual refresh button; it has no automatic refresh loop.

FastAPI, Pydantic/Pydantic Settings and Uvicorn are the runtime stack. pytest, FastAPI TestClient, HTTPX2 and Ruff are development tools. Current Starlette recommends [HTTPX2 for TestClient](https://starlette.dev/testclient/); the deprecated HTTPX dependency is not needed. `pyproject.toml` declares dependencies; `requirements-dev.lock` constrains the tested resolution without machine-specific paths. Refresh that snapshot intentionally in a clean environment, then rerun checks. Python 3.12/3.13 have not been tested here.

No configuration file is required. Optional `backend/.env` settings are illustrated in the sanitized [.env.example](backend/.env.example). Run from `backend/` so only that directory's `.env` is read. Environment variables override the file. Defaults: `LWA_APP_NAME="Light Workbench Analytics API"`, `LWA_ENVIRONMENT=development`, `LWA_LOG_LEVEL=info`, `LWA_HOST=127.0.0.1`, `LWA_PORT=8000`, `LWA_CORS_ORIGINS=[]`. Environment accepts `development`/`test`; host accepts loopback only (`127.0.0.1`/`::1`), port 1024–65535, and CORS accepts explicit loopback origins with ports. Keep CORS empty for this milestone. Use the supplied launcher; do not override Uvicorn to expose the process externally. Access logs are disabled to avoid echoing query values.

In a second PowerShell terminal, from `backend/`:

```powershell
.venv\Scripts\python.exe -m pytest -q
.venv\Scripts\python.exe -m ruff check .
.venv\Scripts\python.exe -m ruff format --check .
.venv\Scripts\python.exe -m pip check
Invoke-RestMethod http://127.0.0.1:8000/api/v1/health/live
```

```text
backend/
  app/main.py            App factory, middleware, routes, optional explicit CORS
  app/__main__.py        Validated loopback-only local launcher
  app/api.py             Versioned reporting, lookup, and query-console routes
  app/core/              Settings and sanitized error handling/logging
  app/schemas.py         Pydantic request/response transport contracts
  app/services/demo.py   Six deterministic fictional runs; filter/page only
  app/reporting/         Disabled-by-default, local-only SQL reporting/diagnostic
  tests/                 In-process API, configuration and isolation checks
  pyproject.toml         Runtime/development dependencies and check configuration
  requirements-dev.lock Tested dependency constraints
```

See [API contracts](docs/API_CONTRACTS.md) for query parameters, response examples, errors and API boundaries. The local query console exposes one bounded read-only `SELECT`/`WITH` operation; there is no database setup, write SQL, or hardware dependency.

## Optional local reporting

Read [reporting database guidance](docs/REPORTING_DATABASE.md) before configuring any target. The repository supports schema/permission checks, bounded run reads, run diagnostics, Pacific-calendar channel/replacement/R06/Q02 aggregates, the D16 current-unit projection, and the owner-approved local read-only query console. Reporting is lazy and disabled by default; synthetic fixtures remain independently runnable. The runtime dependency `tzdata` supplies the IANA Pacific rules on Windows and is constrained in `backend/requirements-dev.lock`.

The query console is on whenever reporting is enabled. `LWA_REPORTING_CONSOLE_TIMEOUT_SECONDS` defaults to `30` and accepts 1–60 seconds. `LWA_REPORTING_CONSOLE_ROW_CAP` defaults to `5000` and accepts 1–20,000 rows. These bounds do not replace the dedicated identity's SQL permissions. Query text, values, results, and returned SQL Server messages are not logged.

From `backend/`, installing the optional 64-bit adapter and checking the default disabled state is safe without SQL Server:

```powershell
.venv\Scripts\python.exe -m pip install -e ".[dev,reporting]" -c requirements-dev.lock
.venv\Scripts\python.exe -m app.reporting
# {"reporting": "disabled"}
```

Microsoft ODBC Driver 18 and pyodbc 5.4.0 were locally enumerated/imported on CPython 3.14 x64. The main test suite uses fake database connections. Reporting configuration uses separate `LWA_REPORTING_*` environment variables only, never the source application's configuration. Use reporting only with the separately recorded owner-approved non-production target and dedicated read-only identity. Full Stage B acceptance still requires the remaining query-plan/cost and sanitized real-failure checks recorded in [STATUS.md](docs/STATUS.md).

## Frontend

React 19, strict TypeScript, Vite, Tailwind CSS 4, a locally owned shadcn/ui button, Recharts, and TanStack Table. Geist fonts are bundled locally. All application-owned mock modules have explicit TypeScript contracts and pure presentation functions; their calculations are illustrative, not validated production analytics. No new dependencies were added in Milestone 1.

```text
src/
  App.tsx                Hash navigation, theme, route loading/error recovery
  screens/               Overview, Failures, Unit, Queries (adapted templates)
  components/            Shared shell/sidebar, controls, activity table/chart
  lib/                   API clients, live-status messages, presentation helpers
  types.ts               Shared screen and filter types
  styles.css             Workbench palette and sample layout adjustments
public/                  Original vector favicon and third-party licenses
scripts/browser-check.mjs
docs/                    Design audit, proposed plan, status, notices
```

## Behavior and limits

- Navigate among all four original screens. Theme preference persists locally; keyboard navigation focuses the shared page frame and skip link. Failed lazy imports offer reload recovery.
- Every page and panel shows live test-database data only. Until a page's first request succeeds it shows a single failure message with Retry; a panel whose own request fails shows its message in place. Panels with no live source were removed (2026-12-02).
- Overview Period, Run purpose and filters drive every live panel; the run activity card keeps its own window. Failures uses one lifted range for replacement activity, current unit status and recommendation linkage.
- Periods are Pacific dates. Last 30 days and This week include today up to now. **Custom range** shows From/To date inputs (both inclusive, at most 366 days, not after today) on Overview, Failures and Unit lookup.
- Recently finished units supports serial search, model/station filters, sorting and empty states over the live response. Its **Finished | Recently tested** toggle (remembered in this browser) switches to every unit with a measurement saved in the range, finished or not, with its current status.
- Unit lookup searches the test database by main-board or switch serial and shows one unit's full detail, either for the selected run or (Most recent) the newest reading per channel across that switch's runs.
- Query console shows the reviewed granted schema, editable read-only SQL, bounded table/chart results, TSV copy, CSV export, inline sanitized errors, and browser-local draft/history. Cancel aborts only the browser request.
- Unsupported actions retain their design appearance as native disabled previews with visible explanation. Saved views/queries, sharing, parameters, Overview pinning, server-side query cancellation, and production metric semantics are deferred.

Reporting architecture: **React → FastAPI → read-only SQL Server**. The browser must never access SQL Server. The separate Light Workbench repository and its database/hardware workflows are untouched.

See [design reference](docs/DESIGN_REFERENCE.md), [status and evidence](docs/STATUS.md), [proposed milestones](docs/PLAN.md), and [third-party notices](docs/THIRD_PARTY.md). Milestone 3 Stage A is complete; Stage B is pending. Milestone 4 is not started and requires separate authorization.
