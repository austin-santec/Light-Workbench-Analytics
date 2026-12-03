# API contracts — Milestones 2–3, Stage B reporting and query console

Local base: `http://127.0.0.1:8000`. API version: `v1`; service version: `0.1.0`. Request and response contracts use Pydantic models in `backend/app/schemas.py`; `/docs` and `/openapi.json` expose the generated specification. The local read-only query console is the only caller-supplied SQL operation and accepts one guarded `SELECT`/`WITH` statement. It has no separate authentication because the approved deployment is local and single-user. The Overview consumes the two run diagnostics plus channel activity, Q02 failure rate, current unit status and the D17 working finished-unit timing view; the four unit-lookup operations are approved row-level evidence APIs.

The Stage B HTTP slices provide two aggregate-only run diagnostics, channel-activity and Q02 failure-rate diagnostics, replacement activity, and the approved unit, run-channel and assignment-hardware evidence lookups. They may consume reporting data only after explicit request-time opt-in; FastAPI startup still does not load pyodbc or connect. Unit lookup may return serials, operators and row-level records under the November 11 owner decision. Real values stay in HTTP responses and are never logged, tested or documented. Synthetic fixtures remain available whenever reporting is not connected. Local diagnostic and database boundaries are documented in [REPORTING_DATABASE.md](REPORTING_DATABASE.md).

## Implemented operations

`GET /api/v1/health/live` has no defined parameters. `HealthResponse`:

```json
{"status":"alive","scope":"process_only"}
```

This proves process responsiveness only, never SQL/database readiness.

`GET /api/v1/system/info` has no defined parameters. `SystemInfo`:

```json
{"service":"Light Workbench Analytics API","service_version":"0.1.0","api_version":"v1","environment":"development","stage":"development_foundation","data_source":"not_connected"}
```

`service` is the configured string; `environment` is `development` or `test`. Remaining identifiers are fixed for this foundation; the service version follows the backend package. No host paths, credentials or infrastructure details are returned.

`GET /api/v1/demo/runs` returns `DemoRunsResponse`: `synthetic` is literal `true`, `items` is an array of `DemoRun`, and `pagination` is a `Pagination` object. These are fictional fixture contracts, not proposed production schemas.

| Query parameter | Type / validation | Default |
| --- | --- | --- |
| `purpose` | Optional enum: `production`, `engineering`, `training`, `calibration` | All purposes |
| `model` | Optional enum: `DEMO-MODEL-A`, `DEMO-MODEL-B` | Both fictional models |
| `limit` | Integer 1–100 inclusive | 20 |
| `offset` | Integer 0–10000 inclusive | 0 |

Filters use exact, case-sensitive matching and intersect (AND), before pagination. Unknown parameters, invalid enums and malformed/out-of-range integers return 422. Empty strings are invalid. Repeated scalar query keys use the framework's last value; clients should send each key once. Newest-first ordering is fixed by the fixture, with unique run IDs. There are six runs and five distinct units; do not count runs as units. No current-time refresh or KPI calculations occur.

Example: `/api/v1/demo/runs?purpose=production&limit=1`

```json
{
  "synthetic": true,
  "items": [{
    "run_id": "DEMO-RUN-0006",
    "unit_id": "DEMO-UNIT-0001",
    "switch_id": "DEMO-SWITCH-0001",
    "model": "DEMO-MODEL-A",
    "purpose": "production",
    "started_at": "2026-11-05T14:00:00Z"
  }],
  "pagination": {"limit": 1, "offset": 0, "total": 3, "has_more": true}
}
```

Run/unit/switch IDs are strings constrained to `DEMO-RUN-`, `DEMO-UNIT-`, `DEMO-SWITCH-` plus four digits. Model and purpose use the enums above. `started_at` is an aware timestamp normalized to UTC, serialized as ISO 8601 with `Z`. These fixture IDs are unrelated to real serial numbers or SQL primary keys.

Pagination values are integers except boolean `has_more`. `total` counts matching runs before slicing, not all records. `has_more` means `offset + limit < total`. No matches or an offset at/beyond the result count returns 200 with `items: []` and `has_more: false`; no invented row or 404. The bounded offset is illustrative and is not a production paging strategy.

### Read-only query console

`GET /api/v1/query/schema` returns `{"data_source":"not_connected"}` when reporting is disabled or invalid. When configured, it returns `data_source: "test_database"`, the established `tls` value, `source: "reviewed_grant_contract"`, and the 14 schema-gated objects with `name`, `kind` (`table`/`view`) and consumed column names. This response is built from the reviewed constants and makes no database/catalog call.

`POST /api/v1/query/execute` accepts exactly `{"sql":"..."}`. The trimmed statement must contain 1–20,000 characters; extra fields are forbidden. Disabled reporting returns the exact 200 `not_connected` envelope without execution. Connected success returns `data_source`, `tls`, UTC execution time, elapsed milliseconds, coarse typed columns, JSON-safe row arrays, row count, truncation, and `multiple_result_sets`. Coarse types are `integer`, `decimal`, `float`, `string`, `boolean`, `datetime`, `date`, `time`, `binary`, or `other`. Decimal values remain strings; non-finite floats become null; binary values are bounded hex strings; strings are capped at 4000 characters. Naive SQL `datetime2` values receive `Z` without changing their stored wall-clock fields, consistent with the reviewed UTC storage contract.

Before execution, the repository validates the target, effective read-only permissions, migrations and consumed columns on the same short-lived connection. It then applies fixed lock/isolation settings and the configured console timeout. At most `LWA_REPORTING_CONSOLE_ROW_CAP` rows are returned after fetching one extra row to detect truncation. Parameters and multiple statements are unsupported; only the first result set is returned and an unexpected additional set is flagged.

Guard rejection returns HTTP 400 `{"code":"statement_rejected","reason":"..."}` without echoing SQL. Reasons are `empty`, `multiple_statements`, `not_select`, `forbidden_keyword:<KEYWORD>`, `too_long`, or `parameters_unsupported`. SQL Server statement errors return HTTP 422 with `code: "query_failed"`, nullable native `sql_error_number`, and a message capped at 500 characters after ODBC-prefix removal and case-insensitive server/database/login redaction. Timeout and connection/preflight failures use the existing sanitized 503 code response. SQL text, values, results, and SQL Server messages are never logged.

`GET /api/v1/reporting/run-activity` is an aggregate-only secondary run diagnostic. Required `started_from` and `started_before` values are timezone-aware ISO 8601 timestamps, normalized to UTC, with `start < end` and a maximum span of 31 days. Optional exact filters are `purpose` (`production`, `engineering`, `training`, `calibration`), `wavelength_mode` (`SM`, `MM`) and `switch_model` (1–30 characters). Purpose defaults to all purposes. Filters intersect and the response echoes the normalized window and filters.

When reporting is disabled or its required configuration is incomplete, HTTP 200 is exactly:

```json
{"data_source":"not_connected"}
```

When connected, `data_source` is `test_database`; `tls` is `verified` or `encrypted_unverified`. `runs.count_basis` is `runs_started_in_window_not_units`: `total`, `by_run_purpose` and `by_completion_status` count runs whose start is in `[started_from, started_before)`. They are never unit counts or finished-unit T12 metrics. Runs are not filtered by analysis status: pending, included, excluded (voided) and superseded runs all count, so this is a raw activity view, not the production report population. Counts and the timing sample come from two separate reads, so a run that ends between them can make the endpoint return 503 `schema_incompatible` once; retrying fixes it.

`timing.open_runs` counts runs without `run_ended_at_utc`; open runs are excluded from every statistics sample. `by_quality` counts ended runs in each of `confirmed`, `checkpoint_estimate`, `partial`, `provisional` and `unavailable`. `active_seconds` and `stopped_seconds` include only `confirmed` timing histories; `elapsed_seconds` includes all ended runs. Active and elapsed blocks return `n`, `mean`, `median`, `p90` and `sample_state`; stopped returns `n`, `mean` and `sample_state`. Median is exact and P90 is the one-based nearest rank `ceil(0.90*n)`. `sample_state` is `no_data` with null numbers at n=0, `small_sample` at 1–9 and `ok` at 10 or more. `flagged_over_90_min` counts ended elapsed values strictly greater than 5400 seconds; flagged observations remain in the statistics. These are T09/T10-style run diagnostics, not per-unit cumulative T12 or production KPIs.

The numeric timing read is capped at 5000 ended runs by fetching at most 5001 numeric-only rows. If more than 5000 exist, `incomplete` is `true` and returned statistics cover only the bounded sample; clients must not present them as complete. No record identifiers are returned.

`GET /api/v1/reporting/test-time-by-configuration` is a secondary **run-level** duration diagnostic grouped by the run's historical `switch_model × wavelength_mode × front_panel_channel_count`. It uses the same required aware UTC window, 31-day maximum, optional `purpose` and optional `wavelength_mode` validation as run activity. It intentionally has no switch-model filter because model is a group key. A null run channel count is retained as its own `front_panel_channel_count: null` group.

Each configuration reports ended `runs`, excluded `open_runs`, elapsed and confirmed-only active duration statistics, confirmed/unavailable timing counts, median elapsed seconds per channel (null for null channel count or no elapsed data), and elapsed observations strictly over 90 minutes. Duration blocks use the same exact mean/median/nearest-rank P90 and sample-state rules as run activity. Groups sort by model, mode and descending channel count with null last. One parameterized read requests at most 5001 rows containing only group keys, numeric durations and timing quality; Python groups at most 5000 and sets `incomplete: true` on overflow. No run, unit, switch, serial, station or operator identifier is returned.

The connected envelope contains `data_source`, `tls`, `window`, `filters`, `incomplete` and `configurations`. Disabled/incomplete reporting returns exactly `{"data_source":"not_connected"}`; enabled reporting failures return the same sanitized 503 contract as run activity. These statistics are T09/T10-style run diagnostics, not T12 per-finished-unit cumulative testing duration or a production KPI.

`GET /api/v1/reporting/channel-activity` implements the approved V06 activity-coverage diagnostic with V07, distinct-unit/run, V11 and boundary-exclusion companions. Repeated `purpose` parameters select one or more unique purposes and default to `production`. Production mixed with technical purposes remains explicitly labeled with every included purpose in the Overview.

The reporting endpoints `channel-activity`, `failure-rate`, `channel-failures`, `failure-concentration`, `failure-wavelengths`, `failure-kpis`, `station-summary`, `unit-status`, `unit-test-time`, `recent-finished-units`, `recent-tested-units`, `unit-outcomes-weekly` and `recommendation-usage` accept five optional exact-equality filters, all ANDed: `switch_model` (1–30 characters), `wavelength_mode` (`SM`/`MM`), `channel_count` (1–200), `station` (positive integer), and `operator` (1–200 characters after trimming). A repeated operator, unknown parameter, or invalid value returns 422. Every connected response from those endpoints echoes exactly `purpose`, `switch_model`, `wavelength_mode`, `channel_count`, `station`, and `operator` under `filters`; unset filters are null. Run-grain results filter candidate runs before their cap using the run's historical switch assignment plus `IL_RUNS.wavelength_mode`, `front_panel_channel_count`, `station_number`, and exact case-as-stored `tested_by`. Unit-grain results filter in Python after the existing bounded cohort: model/mode/channels use D16 context, unit status and recent tested units use the context-run station/operator for filtering, and D17 endpoints use the latest qualifying-run station/operator. Null values never match a set filter. In `failure-kpis`, `units` follows the unit rule and `retest` follows the run rule. A cohort cap reached before unit filtering still sets `incomplete`.

The server captures one `extracted_at_utc` instant T and derives all boundaries from Pacific local dates using `America/Los_Angeles`: today local midnight to T, yesterday's complete local date, Monday local midnight to T, and `last_30_days` from local midnight 29 dates before today to T (today plus the 29 previous local dates). `today`, `this_week`, and `last_30_days` are partial. `daily` remains the 30 complete dates before today plus today, in order. Every daily item has local `date`, UTC `start_utc`/`end_utc`, and `partial`; only its today item is partial, including the zero-width case when T is exactly local midnight. These UTC instants account for 23- and 25-hour DST dates and are the only time boundaries sent to SQL.

The single-period endpoints `unit-status`, `unit-test-time`, `recent-finished-units`, `recent-tested-units`, `channel-failures`, `failure-concentration`, `failure-kpis`, `failure-wavelengths`, `station-summary`, `recommendation-usage`, and `/api/v1/units/search` also accept `period=custom&start_date=YYYY-MM-DD&end_date=YYYY-MM-DD`. Both Pacific dates are inclusive, must be supplied together only for `custom`, satisfy `start_date <= end_date <=` Pacific today at T, and cover at most 366 dates. The custom window is `[start_date` local midnight, `end_date + 1` local midnight`)`; when `end_date` is today its exclusive end is T and `partial` is true. A selected-period response always uses exactly `{key,start_utc,end_utc,partial,start_date,end_date}`: the date fields are ISO dates for `custom` and null for the four fixed keys.

The all-periods endpoints `channel-activity`, `failure-rate`, and `replacement-activity` accept optional `start_date` and `end_date`, both or neither, under the same date/range validation. When present, `periods` gains `custom`, whose normal aggregate shape also contains the two ISO dates; when absent, the map has only the four fixed entries. The fixed entries retain their existing shape. Every cap and `incomplete`/`truncated` rule is unchanged; a long custom range may be incomplete.

Each period and day reports `channels_tested` (exact distinct `(unit_id, logical_channel)`), `attempts` (distinct accepted logical measurement IDs), `units`, `runs`, `extra_candidate_attempts`, and `excluded_unknown_boundary`. Period distinct totals are queried directly and are never sums of daily values. Population A includes logical-role writes in the bounded window whose current parent run is not excluded/superseded, has no superseding pointer, matches every requested filter, has known positive N, and has logical channel in `1..N`; lifecycle state is not a gate. Extra candidates require a known positive N and physical port above N and never enter V06. `excluded_unknown_boundary` counts distinct logical measurement IDs with null/nonpositive N or null/out-of-range logical channel. Accepted older attempts remain V07 activity.

The connected envelope contains `data_source`, `tls`, `extracted_at_utc`, fixed `timezone`, `filters`, the four fixed periods plus optional `custom`, 31-item `daily`, and `incomplete` (currently false because SQL returns exact aggregates). Disabled/incomplete configuration returns exactly `{"data_source":"not_connected"}`; enabled failures return the same sanitized 503 code contract. The result is labeled **channels with test activity** (activity coverage), not finished-unit capacity.

`GET /api/v1/reporting/failure-rate` implements Q02, the **first-observation run-channel failure fraction**. Its purpose/filter defaults, validation, echo, extraction instant and four Pacific periods/31-day series are identical to channel activity. It is not Q01, first-pass unit yield, a unit failure rate, or final disposition. A retest run has its own first observation.

`GET /api/v1/reporting/filter-options?purpose=<purpose>[&purpose=...]` defaults and validates purposes exactly like unit status. It always uses the shared `last_30_days` Pacific window and returns `data_source`, `tls`, extraction/timezone/period metadata, `filters: {purpose}`, sorted unique `switch_models`, `wavelength_modes`, `channel_counts`, `stations`, and non-empty `operators`, plus `operators_truncated` and `incomplete`. Values come from runs with accepted logical-channel activity for the selected purposes; nulls are omitted and arrays may be empty. One fixed read caps each original distinct list at 1000; any such overflow sets `incomplete: true`. Operators are independently capped at the first 200 sorted values; overflow sets `operators_truncated: true` without changing `incomplete`. Disabled reporting and failures use the established exact `not_connected` and sanitized 503 contracts.

For each `(run_id, logical_channel)` in population A, SQL orders every accepted logical attempt in that run by `written_at_utc, measurement_id` and selects rank one before applying `[start_utc,end_utc)`. Each period/day returns `failed` N, `observed` D, nullable `rate` N/D, and `unknown_criteria`. D includes only first observations with a strictly valid saved run limit snapshot. N uses either wavelength strictly greater than that run's `fail_above_db`, without rounding; equality passes. Invalid/missing/inconsistent snapshots are excluded from N and D and add their first observations to `unknown_criteria`. Zero D produces `rate: null`. Warnings and too-good classifications do not enter this metric. `classification_rule` is the literal `strict >, run limit snapshot`.

The SQL aggregation returns per-window/per-run counts and a SQL-parsed `DECIMAL(9,4)` fail limit guarded by `ISJSON`. A separate bounded read returns the same deterministic run set's mode and raw snapshot. Python applies the canonical `parse_limit_snapshot`; a run contributes N and D only when its validated Python limit exactly equals SQL's parsed limit. Invalid snapshots and SQL/Python limit mismatches contribute to `unknown_criteria`, never passes. The deterministic candidate set is capped at 5000 runs; a TOP 5001 snapshot read detects overflow and sets `incomplete: true`. The connected envelope otherwise matches channel activity and disabled/failure behavior is the established exact `not_connected`/sanitized 503 contract.

### Unit lookup

All four operations below use one short-lived reporting connection per request. The same connection performs target, permission, migration and consumed-column preflight before fixed parameterized reads. When reporting is disabled or incomplete, each returns HTTP 200 exactly as `{"data_source":"not_connected"}`. Connected responses contain `data_source: "test_database"` and `tls: "verified" | "encrypted_unverified"`. Enabled reporting failures are the exact sanitized 503 `{"code":"<reporting_code>"}`. Unknown positive IDs return the standard sanitized 404 envelope; nonpositive/malformed path IDs return 422.

`GET /api/v1/units/search` accepts optional `q`, `period`, custom `start_date`/`end_date`, repeatable `purpose`, `switch_model`, `wavelength_mode`, `channel_count`, `station` and `operator`. `period`, purpose and the five shared run filters use the same values and validation as the reporting endpoints, except that period and purpose have no default here. Purpose, when set, contains one to four unique values. The response always echoes nullable `period` and `filters`; `filters` contains nullable `purpose`, `switch_model`, `wavelength_mode`, `channel_count`, `station` and `operator` fields. A present period uses the standard six-key Pacific period object.

Any filter enables filter mode. A unit matches only when one historical run satisfies all set filters together: the run start falls in the optional period, its purpose is selected, its mode/channel-count/station/operator match, and its historical assignment's switch model matches. Null run values do not match set filters. Analysis status, void information and superseding state do not exclude a recorded run. With filter mode, `q` is optional; when present it is ANDed with the run filters and retains the existing case-insensitive contains match against the main-board serial or any historically assigned switch serial. Without filter mode, `q` remains required. A present `q` is trimmed and must contain 2–100 characters in either mode. No `q` and no filter, duplicate purposes, repeated operator values, invalid values and unknown parameters return 422.

The fixed TOP 21 read returns at most 20 units, newest run first (units without runs last), plus `has_more`. Each item contains `unit_id`, main-board serial, nullable part number/model, the active assignment's nullable switch serial/model, nullable latest run start and run count. Latest run and run count remain unit-wide even in filter mode. SQL LIKE metacharacters `%`, `_`, `[` and the escape marker are escaped before binding. Reporting failures return the existing sanitized 503, while disabled reporting returns `not_connected`.

`GET /api/v1/units/{unit_id}` returns:

- `unit`: ID, serial, nullable part number/model/front-panel count, created and updated UTC timestamps;
- `assignments`: newest-first switch assignment history with serial/model/SCPI firmware, CLI firmware status/value, install/remove timestamps and operators, and removal reason. The list is capped at 500; `assignments_incomplete` reports overflow;
- `runs`: newest-first runs capped at 200 with `has_more`. Each includes IDs, start/end, tester/station, mode/band/saved front-panel count/part number/application version, lifecycle/purpose/analysis state, superseding run ID and parsed void details;
- `limits`: the strictly validated saved snapshot fields (`model`, mode, too-good, warning and fail criteria), or null for missing/malformed/internally inconsistent JSON;
- `timing`: timing quality, active/elapsed/stopped seconds and session count from `vw_RunTimingSummary`;
- `counts`: current logical channels and extra candidates measured, plus strict-source-rule failing/warning channel counts. Failure/warning counts are null when the saved limits cannot be validated.

Each assignment has `cli_firmware_status: "available" | "not_recorded" | "invalid"` and `cli_firmware: object | null`. A SQL NULL is `not_recorded`. A value longer than 20,000 characters, a value that is not a JSON object, or any field-validation failure is `invalid`; stored text and parse errors are never returned or logged. Both non-available statuses have `cli_firmware: null`.

An `available` `cli_firmware` object contains exactly `version`, `build_date`, `built_by`, `build_hash`, `firmware_type`, `queried_at_utc`, `source_command` and `raw_text`. `version` and `raw_text` are required non-empty strings and are returned unchanged. `build_date` is a valid `YYYY-MM-DD` string or null. `built_by`, `build_hash` and `firmware_type` are strings or null; missing optional keys become null. `queried_at_utc` is required, must be an ISO timestamp with an offset, and is normalized to UTC with `Z`. `source_command` is required and must equal `"fw"`. Missing required keys and wrong types are invalid. Unknown JSON keys are ignored for forward compatibility.

`GET /api/v1/runs/{run_id}/channels` returns all accepted logical-channel and extra-candidate attempts in separate flat lists. The combined fixed TOP 5001 read returns at most 5000 rows and sets `incomplete` on overflow. Logical attempts order by logical channel, attempt and measurement ID; extras use physical port, attempt and measurement ID. Each row contains the measurement ID, nullable logical channel, physical port, attempt, both wavelength/loss pairs, written UTC/operator and `is_current`, determined by membership in `vw_CurrentILMeasurements`. Current rows receive one classification with precedence `fail` → `too_good` → `warning` → `pass`; invalid/missing limits produce `unknown`. Noncurrent rows have null classification/rule. For valid limits, `classification_rule` is `strict >, run limit snapshot`: fail and warning use source `>` comparisons and too-good uses source `<`. Unknown classifications identify an invalid or missing snapshot instead. Equality at the fail limit is warning when the run has an enabled, lower warning threshold; it is never fail under the source rule. This follows `LimitProfile.classify`, the analytics rule the owner chose on 2026-11-13 (D04).

`GET /api/v1/assignments/{assignment_id}/hardware` returns:

- current channel-map rows with logical, initial/effective ports, replacement flag and latest replacement time;
- oldest-first replacement events and their run/recommendation provenance and notes;
- confirmed extra-port measurements with wavelength/loss pairs, attempt, source run/write time and analysis state;
- only the latest designated/undesignated spare event per physical port;
- newest-first saved analyses for runs in the assignment, with ranked recommendations and `used`, derived from a matching replacement's `source_recommendation_id`.

Channel map, replacements, extra ports and spare lists are each capped at 500; analyses at 200; total recommendations at 2000. One top-level `incomplete` flag reports any overflow. Saved analysis `result_status` is historical evidence only: `fail_no_viable_recovery` is not a final manufacturing disposition, and `used` is recommendation linkage rather than proof of verified work.

All insertion-loss and analysis loss/improvement values serialize as JSON numbers rounded to four decimal places. SQL `DECIMAL(9,4)` values are retained as `Decimal` until response serialization. Every returned timestamp is UTC-aware and serializes with `Z`.

### Replacement activity

`GET /api/v1/reporting/replacement-activity?switch_model=<exact model>` returns recorded replacement activity for Pacific today, yesterday, this week, the last 30 complete Pacific dates, and a 31-date daily series ending with partial today. The optional model filter is exact and follows each event's historical assignment to its switch. There is no purpose filter.

Each period contains `start_utc`, exclusive `end_utc`, `partial`, and `by_attribution` with exact `all`, `production`, `engineering`, `training`, `calibration`, and `unattributed` buckets. Every bucket returns distinct replacement `events`, distinct `(assignment_id, logical_channel)` `channels_replaced`, distinct `units`, nullable `events_per_unit`, `from_recommendation`, and `related_run_not_current`. The ratio is null at zero units; its event numerator and unit denominator remain present. Daily entries carry the same shape so consumers can use exact all/production counts without adding buckets. `administrative_exclusions` is zero because the reviewed schema provides no authoritative classification; `incomplete` is currently false.

All replacement records in `[start_utc,end_utc)` count, including repeated replacements, returns to an initial port, null related runs, and related runs now voided, excluded or superseded. A null related run is `unattributed`; otherwise the related run purpose selects exactly one bucket. Recommendation linkage does not prove compliance or verified physical work. Disabled reporting returns exactly `{"data_source":"not_connected"}` and enabled failures use the established sanitized 503 envelope.

The Failures & replacements screen fetches this endpoint independently on mount and manual refresh, aborts superseded/unmounted requests, and selects among the four server period totals without refetching. Its live panel never replaces or mixes values into the existing synthetic failure/recovery content. The strict client validates all keys, six attribution buckets, nonnegative counts, 31 ordered dates, partial-today placement, zero administrative exclusions, filter echo and sanitized error codes.

### Current unit status

`GET /api/v1/reporting/unit-status?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` returns the current effective status of the bounded D08 cohort. Defaults are `last_30_days` and `production`; purposes are one to four unique values. It accepts and echoes the five shared filters. `period` contains the selected key and its Pacific `[start_utc,end_utc)` bounds, and `extracted_at_utc` is the common current-state evaluation time T.

The cohort contains active assignments with population-A accepted logical activity written in P for the selected purposes. Status is evaluated at T using the newest eligible context run, source-compatible run history, newest accepted reading per required logical channel, current effective port, the context run's validated saved limits and strict `>` failure classification. `review_required` precedes `not_evaluated`; complete assessable units are `passing`, `failing_recovery_available`, `failing_needs_analysis`, or `failing_no_measured_recovery`. The last status supplies the dashboard's Unrecoverable count but means only **currently failing · no measured recovery**, not manufacturing disposition.

`counts` contains every status plus `cohort_units`. `units` contains at most 500 rows with unit/assignment/run IDs, allowed serial/model fields, `channel_count` from the context run's positive `front_panel_channel_count` (otherwise `null`), failing channels with effective ports and both losses, sorted unique `too_good_channels` whose current effective readings are below the saved too-good limit (empty when limits are unknown), the latest saved analysis with current/stale and unused-recommendation counts, and review reasons. Too-good channels are a verify-warning only and do not add a review reason or affect status. An analysis is current when its timestamp is at least the newest effective-reading time and newest assignment-replacement time; this is the documented D16 approximation to source fingerprint freshness. A used recommendation is linkage, not recovery proof. `incomplete` reports cohort or supporting-read caps.

Disabled reporting returns exactly `{"data_source":"not_connected"}` and enabled failures return the established sanitized 503 code. The Overview tile follows its range/purpose controls, removes history/comparison in live mode and shows the two other failing counts. The Failures live list uses production and shares the live replacement panel's range control, sorts no-measured-recovery first, and shows review/not-evaluated counts separately. The Failures reasons panel uses those same D16 rows to group currently failing units by latest saved-analysis state and retitles itself in live mode without asserting final disposition. Strict clients abort superseded requests, validate the entire response, and retain the unchanged demo UI on unavailable responses. The Overview Unit outcomes panel remains synthetic because its split needs out-of-scope Q03/Q05 evidence.

### Finished-unit cumulative test time

`GET /api/v1/reporting/unit-test-time?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` implements the bounded D17 working T12 view. Defaults are `last_30_days` and `production`; period/purpose/shared-filter validation and echo, `not_connected`, and sanitized 503 behavior match unit status. The cohort is at most 500 active assignments with either a qualifying selected-purpose run ending in `[S,E)`, or a saved analysis on a selected-purpose assignment run analyzed in `[S,E)`. The shared D16 projection classifies each cohort unit at extraction time without duplicating its SQL or status logic.

A counted unit is current D16 `passing` (`outcome: passed`), or `failing_no_measured_recovery` whose current latest saved result is `fail_no_viable_recovery` or `not_applicable_no_extra_ports` (`outcome: unrecoverable`). This is a working finished rule, not final manufacturing disposition. Its finish date is the latest qualifying-run end, or for an unrecoverable unit the later of that and latest analysis time; only finish dates in `[S,E)` remain. Every selected-purpose run across all historical assignments qualifies unless its analysis status is excluded/superseded or it has a superseding pointer; lifecycle does not gate it. An open qualifying run excludes the whole unit. Each ended run uses nonnegative `active_test_ms` only when timing quality is `confirmed`, otherwise positive `elapsed_ms`; one missing duration excludes the whole unit. No inter-run gap is counted.

`finished` contains exact nonnegative `passed` and `unrecoverable` counts for D17-finished units whose finish date is in `[S,E)` and that have no open qualifying run. These counts include finished units with missing duration, so their sum can exceed `units.length`; each outcome count must be at least the matching timed-unit count. `units`, ordered by finish date descending then unit ID, returns only the duration-complete subset with `unit_id`, allowed `main_board_serial`, outcome, finish time, total milliseconds, run count, confirmed-active run count and elapsed-fallback run count. `excluded` always contains zero-or-positive `review_required`, `not_evaluated`, `failing_recovery_available`, `failing_needs_analysis`, `other_saved_result`, `run_in_progress`, `missing_duration` and `outside_period` counts. `incomplete` covers the cohort, shared D16 supporting reads or the TOP 100001 all-assignment timing read.

The endpoint accepts the selected summary period, purposes, and five shared filters for both detailed time-to-test and KPI consumers. Its connected response supplies **Units completed** from `finished` and **Avg test time per unit** from the duration-complete `units`. Exact response keys and finished/unit consistency are validated independently by clients.

### Finished-unit outcomes by week

`GET /api/v1/reporting/unit-outcomes-weekly?purpose=<purpose>[&purpose=...]` applies the same D17 outcome and finish-date pipeline over eight Pacific Monday-start weeks, oldest first. The current week ends at extraction and is `partial: true`; the prior seven are complete. Production is the default. The five shared filters are accepted and fully echoed; `period` and every unknown parameter are rejected. Model, mode and channel count use the unit's D16 context configuration. Station and operator, when set, use the same latest qualifying run; no latest-run filter follow-up query runs when both are unset. Null never matches a set filter. Disabled reporting and failures use the established exact `not_connected` and sanitized 503 contracts.

Each week returns UTC bounds, its Pacific `local_start_date`, partial flag and counts for `passed_no_replacement`, `passed_after_replacement` and `unrecoverable`. Passed units have `replaced: true` when any `CHANNEL_REPLACEMENTS` row exists through any historical assignment; unrecoverable units are never split and always return false. Duration availability does not affect this endpoint. `units` contains each included unit once, ordered by finish time descending then unit ID, and identifies its week start. `excluded` contains all D17 unfinished/outside-period reasons except timing-only `missing_duration`; `incomplete` covers every shared cohort/supporting cap. Response validation requires eight contiguous weeks and exact equality between week counts and unit rows.

The Failures panel requests fixed production data independently of its range control. Connected mode uses the live legend **Passed, no replacement**, dynamic nice-scale SVG bars and explicit current-week/exclusion/incomplete notes. Loading and every unavailable response preserve the original synthetic panel and its **Passed first time** legend.

### Station summary

`GET /api/v1/reporting/station-summary?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` returns station-level diagnostics for the selected shared Pacific period. `period` defaults to `last_30_days`, preserving the prior unfiltered result, and is echoed in the response. Purpose/shared-filter validation, `not_connected` and the sanitized 503 match unit status. Station means `IL_RUNS.station_number`; `IL_RUNS.tested_by` is used only by the optional operator predicate and operator names are not returned as station rows.

Candidate runs are exactly failure-rate's population seeded by logical activity in the window (TOP 5000; the TOP 5001 limits read sets `incomplete`). Each run with logical-channel activity in the window contributes to its station; a null station is reported as `station_number: null`, listed last. Per station, and pooled in `totals`:

- `runs`, `units` (distinct units through the run's assignment; totals count distinct units overall);
- Q02 `failed`, `observed`, nullable `rate` and `unknown_criteria` with failure-rate's exact rule. Station sums equal failure-rate's `last_30_days` values when neither response is incomplete;
- V08/V10 `active_run_channels` (run-channels with an accepted attempt in the window), `retested_run_channels` (those with an attempt in the window that has an earlier accepted attempt in the same run; the earlier one may predate the window) and nullable `retest_share`. A later run on the same unit is not a retest;
- `seconds_per_channel` {`median` four-place string or null, `n`}: for ended runs with `vw_RunTimingSummary.elapsed_ms`, elapsed seconds divided by the run's front-panel count. This is a wall-clock run diagnostic including pauses, not T12 per-unit time.

The Overview Stations table can request any shared period and filters. It shows an **All stations** row, bars relative to the highest station rate, `—` for null values and a neutral station-level note in place of the demo callout. Unavailable states keep the demo table and callout.

### Channel failures by logical channel

`GET /api/v1/reporting/channel-failures?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` returns Q02, the first-observation run-channel failure fraction, for one shared Pacific period split by logical channel. Defaults are `last_30_days` and `production`; the five shared filters may also be supplied. Validation, filter echo, `not_connected` and the sanitized 503 match failure-rate; `period` is echoed like unit status.

The population, first-observation ranking, strict `>` rule at either wavelength, unknown-criteria handling and SQL/Python limit agreement are exactly failure-rate's. The only differences are the candidate-run seed, which is the selected `[S,E)` instead of the 31-day superset, and the grouping by `logical_channel`. `channels` lists, in channel order, each channel with `failed`, `observed`, nullable `rate` and `unknown_criteria`, omitting channels with no first observation in P. `totals` are the sums over channels; `runs` counts contributing candidate runs and `max_channel` is their largest front-panel count (null when none). When neither response is `incomplete`, `totals.failed`/`observed`/`unknown_criteria` equal failure-rate's period values for the same period and filters. Different seed windows can make capped (`incomplete`) results differ. This is not Q01, first-pass unit yield or a unit failure rate.

The Overview **Failures by logical channel** heatmap uses the selected range and purposes (mode/model unset), colors each channel by rate relative to the highest channel rate, rings up to three highest-rate failing channels, shows `—` for channels with no observations, and keeps the original demo heatmap in every unavailable state.

### Failure concentration by logical channel and measured port

`GET /api/v1/reporting/failure-concentration?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` returns the same Q02 first-observation population for one shared Pacific period, split both by logical channel and by the physical port recorded on that first measurement. Defaults are `last_30_days` and `production`; one to four unique purposes are allowed. The five shared filters apply to candidate runs before the shared cap and are fully echoed. Period/filter echo, `not_connected`, validation and sanitized 503 behavior match channel failures.

`channels` lists each observed logical channel in numeric order. `ports` lists each `(physical_port,extra)` key by port number with non-extra before extra; a number can therefore appear twice when it is above one run's front-panel count but within another's. Every item reports `failed`, `observed`, nullable `rate` and `unknown_criteria`. `extra` means the measured port is greater than that row's saved run front-panel count. Unknown/invalid saved limits are excluded from N/D and counted as unknown; a non-null SQL-parsed limit that disagrees with the valid Python snapshot fails closed as `schema_incompatible`. Channel sums and port sums each equal `totals`; `runs` counts contributing candidate runs and `incomplete` reports the shared run cap. When neither response is incomplete or rejected for a limit disagreement, totals and per-channel counts equal channel failures for the same period and purposes.

The Failures **Where failures concentrate** panel ranks nonzero-failure channels and ports by failures, rate and number, shows up to five of each, and labels per-run extra ports without making the demo's unsupported port-50 candidate claim. Unavailable states retain the original synthetic panel.

### Failure wavelengths

`GET /api/v1/reporting/failure-wavelengths?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` returns the Q02 first-observation population split by which recorded wavelength exceeded the run's saved limit. Defaults are `last_30_days` and `production`; purposes are one to four unique values and the five shared filters apply at run grain. Period/filter echo, `not_connected`, validation, the shared run-cap `incomplete` flag and sanitized 503 behavior match channel failures.

`pairs` contains only pair keys with at least one failed observation and is ordered by `wavelength_mode`, `wavelength_1_nm`, then `wavelength_2_nm`, ascending. A key is the row's recorded `wavelength_mode` (`SM` or `MM`) and two positive, distinct integer nm values. Each item has non-negative `failed`, `first_only`, `second_only` and `both` counts, with `failed >= 1` and `failed = first_only + second_only + both`. Null loss is not over the limit on that side. `totals` contains `failed`, `observed`, `unknown_criteria` and `runs`; pair failures sum to total failures and observed is at least failed. Unknown criteria contribute only to `unknown_criteria`. When neither response is incomplete, all four totals equal failure concentration for the same period and purposes.

### Recommendation usage

`GET /api/v1/reporting/recommendation-usage?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` returns R06 saved-recommendation linkage for analyses saved in the selected Pacific period. Defaults are `last_30_days` and `production`; purposes are one to four unique values. The five shared filters apply to the analysed run in `analysis_population` and are fully echoed. Model follows that run's historical assignment to `SWITCHES`; mode, channels, station and operator use the analysed `IL_RUNS` row, and null never matches a set filter. The response echoes the period and filters, reports extraction time T, and uses the same `not_connected`, validation and sanitized 503 behavior as current unit status.

`analyses` reports the valid cohort, valid analyses with at least one recommendation, and period/purpose-matching analyses excluded only because their context run is excluded, superseded or has a superseding pointer. `recommendations` and `linked` contain distinct recommendation-ID totals split into `required`, `optional` and `other`. Linkage searches replacement records through T, including a replacement outside P. `linked_share` is a four-place decimal string or null at zero recommendations. The linked and all-cohort predicted-improvement objects each return a four-place decimal string plus n, or null at n=0; these values are saved analysis predictions, not measured outcomes.

`unlinked_events` counts period replacement records without a source recommendation whose related run has a selected purpose. `unlinked_unattributed` separately counts unlinked period records with no related run. `linked_events_in_period` is selected-purpose event-time context and is not the linkage numerator, which counts distinct cohort recommendation IDs through T. Missing linkage is unknown recording, not evidence that guidance was ignored.

The Failures panel uses production and the same lifted range as replacement activity and current unit status. Connected content carries the live badge, four R06/context tiles, manual refresh and the required interpretation note. Loading, reporting-off, unreachable, invalid and database-failure states keep the original demo subtitle and all four original demo tiles unchanged. The strict client aborts superseded requests and validates the complete response, category arithmetic, n values, decimal strings and filter echo.

### Overview frontend consumption

During Vite development, `/api` is proxied to loopback `http://127.0.0.1:8000`; production build output has no proxy configuration. The Overview card computes the last 30 complete UTC days and sends the exclusive current-UTC-midnight boundary, keeping the window at exactly 30 days. It refetches on mount, Run purpose changes and manual refresh only.

One selected purpose produces one filtered request. All four selected purposes produce one unfiltered request. Two or three selected purposes produce one request per purpose; the client sums only run counts, completion counts, timing-quality counts, open runs and the incomplete flag. It never combines means, medians or quantiles, and suppresses those statistics for partial multi-purpose selections.

The client validates the complete response shape and known enum keys before rendering. It renders only fixed labels, aggregate numbers, the bounded window, the known TLS state and a sanitized 503 code. `not_connected`, network/backend-down, invalid-response and incomplete-sample states remain inside the live card and do not affect synthetic Overview content.

Configuration timing is requested for one selected purpose or, when all four are selected, one unfiltered request. Two or three selected purposes show a selection prompt because means, medians and quantiles cannot be combined. A separate unfiltered run-activity result supplies live purpose-chip counts while connected; the chips fall back to their labeled synthetic counts otherwise.

Channel activity sends all selected purposes in one request, so SQL computes exact distinct totals across the selection rather than the browser adding purpose totals. It refetches on mount, range/purpose changes and its manual refresh. The selected range chooses one of the four server periods; the live sparkline and daily chart use all 31 days and visibly mark today partial. Connected values carry **Live · test database** plus every included purpose. Reporting-off, unreachable, 503 and invalid responses retain the established demo tile/chart without adding another banner. The disabled Model, Mode, Channels, Station and Operator previews are explicitly labeled as not applied; the strict client supports mode/model parameters when those controls become active.

Failure rate also sends all selected purposes in one request and aborts superseded or unmounted requests. The selected range chooses its direct server period; manual refresh refetches. When connected, the Channel failure rate tile shows one-decimal N/D, its N-of-D first-observation basis, the strict rule, included purposes, unknown-criteria note when nonzero, and a 31-day sparkline whose null-rate dates remain gaps. The daily chart uses the same 31 dates, marks today partial, names the strict saved-run-limit rule and Pacific date range accessibly, and keeps null dates as gaps. There is no comparison badge. Any unavailable/failed response leaves both views on their labeled synthetic demo values.

Current unit status likewise sends every selected Overview purpose in one request. Range/purpose changes and manual refresh abort superseded requests. Its live KPI has no historical sparkline or comparison because the endpoint is a current-state projection. On Failures, changing the replacement range refetches the current-unit cohort for the matching period; no separate period selector is introduced.

### Unit frontend consumption

The Unit screen probes `GET /api/v1/units/search` on mount. `not_connected`, an unreachable backend and a sanitized 503 retain the established synthetic unit screen and add an honest state note; a 503 exposes only its validated reporting code. A connected response switches the whole screen to live mode. Live and synthetic values are never combined within a panel, and every live evidence panel is labeled **Live · test database**.

Live search trims input, waits until at least two characters are present, debounces for approximately 250 ms and aborts every superseded request. Only the response for the current text is rendered. Exact case-insensitive main-board or switch-serial matches open directly; the result list otherwise shows the bounded search fields and `has_more` refinement state. Timestamps render in the browser's local time with the original UTC value retained in the `time` element and tooltip.

The hash route accepts `#/unit?unit=<positive_id>` and optional `&run=<positive_id>`. The existing `?serial=` route remains a search prefill and continues to drive the demo fixture when live reporting is unavailable. Unit/run choices update browser history; reload, back and forward navigation restore both IDs. Missing positive IDs use the API's not-found state, while malformed/nonpositive IDs are rejected locally without issuing a detail request.

After unit detail loads, the newest run is selected when the route has no run ID. The client then requests that run's channel attempts and its assignment's hardware independently. Completed hardware responses are cached by assignment for the lifetime of the open Unit screen. Channel and hardware failures stay local to their dependent sections. A stopped backend therefore leaves the unit frame visible with sanitized failure messages rather than substituting synthetic values or blanking the screen.

Transport DTO guards validate every documented key, nested object, enum, timestamp, identifier and numeric/null boundary for all four responses. Unknown enum values and malformed bodies become `invalid_response`; 404 becomes `not_found`; 503 accepts only a short lowercase reporting code. Pure rendering derivations select current attempts, construct chronological events, group attempt history and map API classifications without recomputing classification or limits. Saved `result_status` and recommendation `used` remain historical evidence labels, never final disposition or verified-repair claims.

While live mode is connected, the Unit sidebar reads and writes at most five recently opened units in `localStorage`. The stored records contain only positive unit IDs and serial strings; parsing and writes are guarded with `try/catch`. Demo mode retains the three synthetic example links.

### Recent finished units

`GET /api/v1/reporting/recent-finished-units?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` lists at most 100 newest D17-finished units for the selected Pacific summary period. Defaults, shared-filter validation, period/filter echo, `not_connected`, and sanitized 503 behavior match unit test time. Filtering occurs before the 100-row display cap. Missing-duration units remain listed with `total_ms: null`; an open qualifying run excludes the unit. Each exact-key row carries the D16 context configuration, latest qualifying-run station, distinct historical replacement channels, distinct first-observation failed channels (or null plus `failed_unknown`), and the worst current effective insertion-loss reading with wavelength and saved-limit verdict. `truncated` reports more than 100 eligible rows; `incomplete` reports any bounded source or follow-up overflow.

### Recent tested units

`GET /api/v1/reporting/recent-tested-units?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` lists at most 100 units from the filtered D16 unit-status cohort, newest qualifying measurement write first and then `unit_id`. Defaults are `last_30_days` and `production`; one to four unique purposes, the five shared exact filters, unknown-parameter rejection, period/filter echo, `not_connected`, and sanitized 503 behavior match recent finished units. `truncated` reports more than 100 filtered cohort rows. `incomplete` reports any cohort, projection, all-assignment run, or latest-run follow-up overflow.

Each exact-key row contains `unit_id`, `main_board_serial`, D16-context `switch_model`, `wavelength_mode`, nullable `channel_count`, latest qualifying selected-purpose-run `station_number`, `last_activity_utc`, `latest_run_started_at_utc`, nullable `latest_run_ended_at_utc`, `run_in_progress`, `qualifying_run_count`, current D16 `status`, nullable D17 `finished_outcome`, current `failing_channels`, nonnegative `too_good_channels` count, and the three nullable `worst_il_db`, `worst_il_wavelength_nm`, and `worst_il_over_limit` fields. The too-good count is the size of the same current D16 warning-channel list returned by unit status. The latest run and run count span every historical assignment. Finished outcome applies the current D17 status rule without an in-period finish-date requirement, and an open run does not remove the row. Worst IL uses the recent-finished-units current-effective-reading rule; its three fields are either all null or all set. A started run with no qualifying logical-channel measurement written in the selected period is outside this cohort and does not appear.

### Failure KPIs

`GET /api/v1/reporting/failure-kpis?period=today|yesterday|this_week|last_30_days&purpose=<purpose>[&purpose=...]` returns integer inputs for the five live Failures KPI tiles. Defaults are `last_30_days` and `production`; purposes are one to four unique values and the five shared filters apply with the mixed unit/run grain described above. Unknown parameters are rejected. Period/filter echo, the exact `not_connected` envelope, and sanitized 503 behavior match recent finished units.

`units` contains `finished`, `passed_no_replacement`, `passed_after_replacement`, `unrecoverable`, `replacement_units`, `replaced_channels`, `first_pass`, and `first_pass_unknown`. Finished is the sum of the three outcomes. Replacement units are D17-finished units with at least one distinct historical replaced logical channel; every passed-after-replacement unit is included, while an unrecoverable unit may have zero replacements. `replaced_channels` sums each replacement unit's distinct logical channels across all historical assignments. Missing-duration finished units count, open qualifying runs do not, and the 100-row recent-units display cap does not apply.

`first_pass` is the labelled proxy count of D17-finished units with no historical replacement and zero distinct failed logical channels under the recent-finished-units first-observation rule. `first_pass_unknown` counts no-replacement units whose first-observation failure count is unknown; replacement units enter neither count. Both are non-negative integers, `first_pass + first_pass_unknown <= finished - replacement_units`, and `first_pass <= passed_no_replacement + unrecoverable`. When neither response is incomplete or truncated, the counts equal the same-period/purpose recent-finished-unit row tally (`replaced_channels == 0 && failed_channels == 0`, or `replaced_channels == 0 && failed_unknown`). The client computes yield as `first_pass / (finished - first_pass_unknown)`, with null when the denominator is zero.

`retest` contains `active_run_channels` and `retested_run_channels` using station summary's V08/V10 within-run definition for the selected period. A predecessor before the selected period can make an in-period attempt a retest; an attempt in another run cannot. The client computes all ratios. Every count is a non-negative integer, retested cannot exceed active, and `incomplete` is true when any cohort, replacement, first-observation row/run, criteria, or retest candidate-run cap overflows.

## Errors

`ErrorResponse` wraps `{error: {code: string, message: string, details: ErrorDetail[]}}`; details contain only `{field: string, code: string}`. Example invalid `limit=0`:

```json
{"error":{"code":"validation_error","message":"Request parameters are invalid.","details":[{"field":"query.limit","code":"greater_than_equal"}]}}
```

| HTTP status | Code / message | Details |
| --- | --- | --- |
| 422 | `validation_error` / `Request parameters are invalid.` | Field locations and validator codes; no input values or validation context |
| 404 | `not_found` / `Resource not found.` | Empty; includes unknown routes and unimplemented detail URLs |
| 405 | `method_not_allowed` / `Method not allowed.` | Empty; retains the HTTP `Allow` header |
| 500 | `internal_error` / `An internal error occurred.` | Empty; includes response-schema failures |

The reporting endpoint also returns HTTP 503 as exactly `{"code":"<sanitized_reporting_code>"}` when enabled reporting fails. It never includes driver text, target details, query values or TLS/configuration details. Invalid reporting query parameters use the same sanitized 422 envelope above.

Other raised HTTP exceptions use their status with `http_error` / `Request could not be completed.`. Consumers should branch on status and top-level code, not validator wording/codes, which may evolve with dependencies. Errors never include consumer-visible tracebacks. Local internal-error logs retain exception type and stack file/function/line locations, omitting exception text, source lines, locals, request bodies and query values. The launcher disables Uvicorn access logging. There is no request-body logging or production logging integration. Invalid startup settings fail before binding, with sanitized messages.

CORS is disabled by default because the frontend remains independent. Optional explicit loopback CORS uses standard middleware preflight semantics (including its own plain-text 400 for rejected preflights), not application JSON errors. Trailing slash normalization may return the framework's standard 307 redirect.

## Future areas — proposed, not implemented

The separate Light Workbench [database architecture](https://github.com/austin-santec/Light-Workbench/blob/810ec42c46ed656eda90ddb5f14dec11fa77a2d8/docs/DATABASE_ARCHITECTURE.md) and [data architecture](https://github.com/austin-santec/Light-Workbench/blob/810ec42c46ed656eda90ddb5f14dec11fa77a2d8/docs/DATA_ARCHITECTURE.md) were consulted read-only. No production application was run or modified. These docs are context; no database connection was made.

| Proposed API area | Decisions required before schemas or endpoints |
| --- | --- |
| Production overview | Reviewed period/timezone, purpose/validity rules, unique units versus runs, accepted/current measurements, explicit elapsed versus active measurement time, aggregate/list reconciliation |
| Run and unit history | Stable identities, assignment/unit/switch provenance, separate run state and derived quality, bounded search/paging and safe disclosure |
| Channel measurements | Logical channel versus physical port, attempts versus current accepted values, wavelength/units/precision, criteria/reference snapshots, front-panel versus extra candidates |
| Quality and replacements | Reviewed criteria snapshots, events versus unique replaced channels, assignment scope, recommendation usage versus verified work, saved no-recovery analyses versus final manufacturing disposition, current versus stale historical analyses |
| Saved reports | Allowlisted report definitions, reviewed read models, bounded filters/results and disclosure/export rules; no arbitrary SQL execution implied by the sample Queries screen |

Architecture is **React → FastAPI → read-only SQL Server**; browser-to-database access remains forbidden. The Overview card consumes this endpoint through the Vite loopback proxy; other screens remain fixture-only. React's colors, SVG geometry, chart formatting and view state remain client concerns; its synthetic presentation contracts are not production DTOs. Final production metrics and record-level APIs remain deferred.
