"""Bounded cumulative production-run time for units finished under working rule D17."""

from __future__ import annotations

from collections import Counter, defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Literal

from app.reporting.adapter import ReportingError
from app.reporting.channel_activity import ActivityWindow
from app.reporting.filters import unit_matches_filters
from app.reporting.models import (
    FinishedUnitCounts,
    TimingQuality,
    UnitOutcomesWeeklyQuery,
    UnitTestTimeQuery,
)
from app.reporting.unit_status import (
    COHORT_SQL,
    UNIT_STATUS_COHORT_CAP,
    UNIT_STATUS_RUN_CAP,
    CohortAssignment,
    ProjectionMeasurement,
    UnitStatus,
    UnitStatusProjection,
    _optional_positive_int,
    _positive_int,
    _utc,
    filter_unit_status_projections,
    read_unit_status_projections,
)
from app.schemas import RunPurpose

_PURPOSE_SLOTS = 4
_LATEST_RUN_FILTERS_SQL = f"""
WITH ranked_runs AS (
    SELECT a.unit_id, r.station_number, r.tested_by,
        ROW_NUMBER() OVER (
            PARTITION BY a.unit_id
            ORDER BY r.run_started_at_utc DESC, r.run_id DESC
        ) AS run_rank
    FROM dbo.UNIT_SWITCH_ASSIGNMENTS AS a
    JOIN dbo.IL_RUNS AS r ON r.assignment_id = a.assignment_id
    WHERE a.unit_id IN ({{placeholders}})
        AND r.run_purpose IN ({", ".join("?" for _ in range(_PURPOSE_SLOTS))})
        AND r.analysis_status NOT IN ('excluded', 'superseded')
        AND r.superseded_by_run_id IS NULL
)
SELECT TOP ({UNIT_STATUS_COHORT_CAP + 1}) unit_id, station_number, tested_by
FROM ranked_runs
WHERE run_rank = 1
ORDER BY unit_id
"""
FINISHED_ANALYSIS_RESULTS = {
    "fail_no_viable_recovery",
    "not_applicable_no_extra_ports",
}
EXCLUDED_KEYS = (
    "review_required",
    "not_evaluated",
    "failing_recovery_available",
    "failing_needs_analysis",
    "other_saved_result",
    "run_in_progress",
    "missing_duration",
    "outside_period",
)
FinishedOutcome = Literal["passed", "unrecoverable"]

UNIT_TEST_TIME_COHORT_SQL = f"""
WITH selected_purposes(run_purpose) AS (
    SELECT run_purpose
    FROM (VALUES {", ".join("(?)" for _ in range(_PURPOSE_SLOTS))}) AS values_list(run_purpose)
),
report_window(start_utc, end_utc) AS (
    SELECT CAST(? AS datetime2(3)), CAST(? AS datetime2(3))
),
cohort_activity AS (
    SELECT r.assignment_id, r.run_ended_at_utc AS activity_utc
    FROM dbo.IL_RUNS AS r
    JOIN selected_purposes AS purpose ON purpose.run_purpose = r.run_purpose
    CROSS JOIN report_window AS window
    WHERE r.run_ended_at_utc >= window.start_utc
        AND r.run_ended_at_utc < window.end_utc
        AND r.analysis_status NOT IN ('excluded', 'superseded')
        AND r.superseded_by_run_id IS NULL
    UNION ALL
    SELECT r.assignment_id, analysis.analyzed_at_utc AS activity_utc
    FROM dbo.REPLACEMENT_ANALYSES AS analysis
    JOIN dbo.IL_RUNS AS r ON r.run_id = analysis.run_id
    JOIN selected_purposes AS purpose ON purpose.run_purpose = r.run_purpose
    CROSS JOIN report_window AS window
    WHERE analysis.analyzed_at_utc >= window.start_utc
        AND analysis.analyzed_at_utc < window.end_utc
),
newest_activity AS (
    SELECT assignment_id, MAX(activity_utc) AS newest_cohort_activity_utc
    FROM cohort_activity
    GROUP BY assignment_id
)
SELECT TOP ({UNIT_STATUS_COHORT_CAP + 1}) a.assignment_id, u.unit_id,
    u.main_board_serial, s.switch_serial, s.switch_model,
    activity.newest_cohort_activity_utc
FROM newest_activity AS activity
JOIN dbo.UNIT_SWITCH_ASSIGNMENTS AS a ON a.assignment_id = activity.assignment_id
JOIN dbo.UNITS AS u ON u.unit_id = a.unit_id
JOIN dbo.SWITCHES AS s ON s.switch_id = a.switch_id
WHERE a.removed_at_utc IS NULL
ORDER BY activity.newest_cohort_activity_utc DESC, a.assignment_id DESC
"""

_UNIT_TIMING_PREFIX = f"""
SELECT TOP ({UNIT_STATUS_RUN_CAP + 1}) r.run_id, a.unit_id, r.assignment_id,
    r.run_purpose, r.run_started_at_utc, r.run_ended_at_utc,
    r.analysis_status, r.superseded_by_run_id,
    CASE WHEN r.run_ended_at_utc IS NULL THEN NULL ELSE timing.timing_quality END,
    CASE WHEN r.run_ended_at_utc IS NULL THEN NULL ELSE timing.active_test_ms END,
    CASE WHEN r.run_ended_at_utc IS NULL THEN NULL ELSE timing.elapsed_ms END
FROM dbo.UNIT_SWITCH_ASSIGNMENTS AS a
JOIN dbo.IL_RUNS AS r ON r.assignment_id = a.assignment_id
LEFT JOIN dbo.vw_RunTimingSummary AS timing ON timing.run_id = r.run_id
WHERE a.unit_id IN ({{placeholders}})
ORDER BY a.unit_id, r.run_started_at_utc, r.run_id
"""


@dataclass(frozen=True)
class UnitTimingRun:
    run_id: int
    unit_id: int
    assignment_id: int
    run_purpose: RunPurpose
    run_started_at_utc: datetime
    run_ended_at_utc: datetime | None
    analysis_status: str
    superseded_by_run_id: int | None
    timing_quality: TimingQuality | None
    active_test_ms: int | None
    elapsed_ms: int | None


@dataclass(frozen=True)
class UnitTestTimeItem:
    unit_id: int
    main_board_serial: str
    outcome: FinishedOutcome
    finished_at_utc: datetime
    total_ms: int
    run_count: int
    active_run_count: int
    fallback_run_count: int


@dataclass(frozen=True)
class UnitTestTimeMetrics:
    units: tuple[UnitTestTimeItem, ...]
    finished: FinishedUnitCounts
    excluded: dict[str, int]
    incomplete: bool


@dataclass(frozen=True)
class FinishedUnitRecord:
    unit_id: int
    main_board_serial: str
    outcome: FinishedOutcome | None
    exclusion_reason: str | None
    finished_at_utc: datetime | None
    outside_period: bool
    missing_duration: bool
    total_ms: int
    run_count: int
    active_run_count: int
    fallback_run_count: int
    switch_model: str | None = None
    wavelength_mode: str | None = None
    channel_count: int | None = None
    effective_readings: tuple[ProjectionMeasurement, ...] = ()
    fail_limit: Decimal | None = None
    newest_cohort_activity_utc: datetime | None = None
    latest_run_started_at_utc: datetime | None = None
    latest_run_ended_at_utc: datetime | None = None
    run_in_progress: bool = False
    status: UnitStatus | None = None
    failing_channel_count: int = 0
    too_good_channels: tuple[int, ...] = ()


@dataclass(frozen=True)
class FinishedUnitCohort:
    records: tuple[FinishedUnitRecord, ...]
    incomplete: bool


@dataclass(frozen=True)
class LatestRunFilters:
    station: int | None
    operator: str | None


def build_latest_run_filters_query(
    unit_ids: Sequence[int], purposes: Sequence[RunPurpose]
) -> tuple[str, tuple[object, ...]]:
    values = tuple(unit_ids)
    if not values or len(values) > UNIT_STATUS_COHORT_CAP or len(set(values)) != len(values):
        raise ValueError("One to 500 unique bounded unit identifiers are required")
    purpose_values = [purpose.value for purpose in purposes]
    purpose_values.extend([purpose_values[-1]] * (_PURPOSE_SLOTS - len(purpose_values)))
    return (
        _LATEST_RUN_FILTERS_SQL.format(placeholders=", ".join("?" for _ in values)),
        (*values, *purpose_values),
    )


def parse_latest_run_filters(
    rows: Sequence[Sequence[object]], unit_ids: set[int]
) -> dict[int, LatestRunFilters]:
    filters: dict[int, LatestRunFilters] = {}
    for row in rows:
        if len(row) != 3 or not isinstance(row[2], str):
            raise ReportingError("schema_incompatible")
        unit_id = _positive_int(row[0])
        if unit_id not in unit_ids or unit_id in filters:
            raise ReportingError("schema_incompatible")
        filters[unit_id] = LatestRunFilters(station=_optional_positive_int(row[1]), operator=row[2])
    return filters


def filter_finished_unit_records(
    records: Sequence[FinishedUnitRecord],
    query: UnitTestTimeQuery | UnitOutcomesWeeklyQuery,
    latest_run_filters: dict[int, LatestRunFilters],
) -> tuple[FinishedUnitRecord, ...]:
    return tuple(
        record
        for record in records
        if unit_matches_filters(
            query,
            switch_model=record.switch_model,
            wavelength_mode=record.wavelength_mode,
            channel_count=record.channel_count,
            station=(
                None
                if record.unit_id not in latest_run_filters
                else latest_run_filters[record.unit_id].station
            ),
            operator=(
                None
                if record.unit_id not in latest_run_filters
                else latest_run_filters[record.unit_id].operator
            ),
        )
    )


def finished_outcome(projection: UnitStatusProjection) -> FinishedOutcome | None:
    """Apply the reusable D17 working finished-unit rule to one D16 projection."""
    if projection.status == "passing":
        return "passed"
    analysis = projection.latest_analysis
    if (
        projection.status == "failing_no_measured_recovery"
        and analysis is not None
        and analysis.current
        and analysis.result_status in FINISHED_ANALYSIS_RESULTS
    ):
        return "unrecoverable"
    return None


def _cohort_params(
    query: UnitTestTimeQuery | UnitOutcomesWeeklyQuery, window: ActivityWindow
) -> tuple:
    purposes = [purpose.value for purpose in query.purposes]
    purposes.extend([purposes[0]] * (_PURPOSE_SLOTS - len(purposes)))
    return *purposes, window.start_utc, window.end_utc


def build_unit_timing_query(unit_ids: Sequence[int]) -> tuple[str, tuple[int, ...]]:
    values = tuple(unit_ids)
    if not values or len(values) > UNIT_STATUS_COHORT_CAP:
        raise ValueError("One to 500 bounded unit identifiers are required")
    return _UNIT_TIMING_PREFIX.format(placeholders=", ".join("?" for _ in values)), values


def _nonnegative_int(value: object) -> int:
    if type(value) is not int or value < 0:
        raise ReportingError("schema_incompatible")
    return value


def _timing_runs(
    rows: Sequence[Sequence[object]], cohort_unit_ids: set[int]
) -> list[UnitTimingRun]:
    parsed: list[UnitTimingRun] = []
    for row in rows:
        if len(row) != 11:
            raise ReportingError("schema_incompatible")
        unit_id = _positive_int(row[1])
        if unit_id not in cohort_unit_ids:
            raise ReportingError("schema_incompatible")
        try:
            purpose = RunPurpose(row[3])
        except (TypeError, ValueError):
            raise ReportingError("schema_incompatible") from None
        started = _utc(row[4])
        ended = None if row[5] is None else _utc(row[5])
        if ended is not None and ended < started:
            raise ReportingError("schema_incompatible")
        if row[6] not in {"pending", "included", "excluded", "superseded"}:
            raise ReportingError("schema_incompatible")
        if ended is None:
            if any(value is not None for value in row[8:11]):
                raise ReportingError("schema_incompatible")
            quality = None
            active = None
            elapsed = None
        else:
            try:
                quality = TimingQuality(row[8])
            except (TypeError, ValueError):
                raise ReportingError("schema_incompatible") from None
            active = None if row[9] is None else _nonnegative_int(row[9])
            elapsed = None if row[10] is None else _nonnegative_int(row[10])
        parsed.append(
            UnitTimingRun(
                run_id=_positive_int(row[0]),
                unit_id=unit_id,
                assignment_id=_positive_int(row[2]),
                run_purpose=purpose,
                run_started_at_utc=started,
                run_ended_at_utc=ended,
                analysis_status=row[6],
                superseded_by_run_id=_optional_positive_int(row[7]),
                timing_quality=quality,
                active_test_ms=active,
                elapsed_ms=elapsed,
            )
        )
    return parsed


def summarize_finished_unit_cohort(
    cohorts: Sequence[CohortAssignment],
    projections: Sequence[UnitStatusProjection],
    run_rows: Sequence[Sequence[object]],
    query: UnitTestTimeQuery | UnitOutcomesWeeklyQuery,
    window: ActivityWindow,
    cohort_activity: dict[int, datetime] | None = None,
) -> tuple[FinishedUnitRecord, ...]:
    cohort_by_unit = {item.unit_id: item for item in cohorts}
    if len(cohort_by_unit) != len(cohorts):
        raise ReportingError("schema_incompatible")
    projection_by_unit = {item.unit_id: item for item in projections}
    if set(projection_by_unit) != set(cohort_by_unit):
        raise ReportingError("schema_incompatible")
    runs_by_unit: dict[int, list[UnitTimingRun]] = defaultdict(list)
    for run in _timing_runs(run_rows, set(cohort_by_unit)):
        runs_by_unit[run.unit_id].append(run)

    selected_purposes = set(query.purposes)
    records: list[FinishedUnitRecord] = []
    for unit_id, cohort in cohort_by_unit.items():
        projection = projection_by_unit[unit_id]
        outcome = finished_outcome(projection)
        qualifying = [
            run
            for run in runs_by_unit[unit_id]
            if run.run_purpose in selected_purposes
            and run.analysis_status not in {"excluded", "superseded"}
            and run.superseded_by_run_id is None
        ]
        latest_run = max(
            qualifying,
            key=lambda run: (run.run_started_at_utc, run.run_id),
            default=None,
        )
        shared = {
            "switch_model": cohort.switch_model,
            "wavelength_mode": projection.wavelength_mode,
            "channel_count": projection.channel_count,
            "effective_readings": projection.effective_readings,
            "fail_limit": projection.fail_limit,
            "newest_cohort_activity_utc": (
                None if cohort_activity is None else cohort_activity[cohort.assignment_id]
            ),
            "latest_run_started_at_utc": (
                None if latest_run is None else latest_run.run_started_at_utc
            ),
            "latest_run_ended_at_utc": (
                None if latest_run is None else latest_run.run_ended_at_utc
            ),
            "run_in_progress": any(run.run_ended_at_utc is None for run in qualifying),
            "status": projection.status,
            "failing_channel_count": len(projection.failing_channels),
            "too_good_channels": projection.too_good_channels,
        }
        if outcome is None:
            reason = (
                "other_saved_result"
                if projection.status == "failing_no_measured_recovery"
                else projection.status
            )
            records.append(
                FinishedUnitRecord(
                    unit_id,
                    cohort.main_board_serial,
                    None,
                    reason,
                    None,
                    False,
                    False,
                    0,
                    len(qualifying),
                    0,
                    0,
                    **shared,
                )
            )
            continue
        if any(run.run_ended_at_utc is None for run in qualifying):
            records.append(
                FinishedUnitRecord(
                    unit_id,
                    cohort.main_board_serial,
                    outcome,
                    "run_in_progress",
                    None,
                    False,
                    False,
                    0,
                    len(qualifying),
                    0,
                    0,
                    **shared,
                )
            )
            continue
        if not qualifying:
            records.append(
                FinishedUnitRecord(
                    unit_id,
                    cohort.main_board_serial,
                    outcome,
                    None,
                    None,
                    False,
                    True,
                    0,
                    0,
                    0,
                    0,
                    **shared,
                )
            )
            continue
        total_ms = 0
        active_count = 0
        fallback_count = 0
        missing_duration = False
        for run in qualifying:
            if run.timing_quality is TimingQuality.CONFIRMED and run.active_test_ms is not None:
                total_ms += run.active_test_ms
                active_count += 1
            elif run.elapsed_ms is not None and run.elapsed_ms > 0:
                total_ms += run.elapsed_ms
                fallback_count += 1
            else:
                missing_duration = True
                break
        finished_at = max(
            run.run_ended_at_utc for run in qualifying if run.run_ended_at_utc is not None
        )
        if outcome == "unrecoverable" and projection.latest_analysis is not None:
            finished_at = max(finished_at, projection.latest_analysis.analyzed_at_utc)
        records.append(
            FinishedUnitRecord(
                unit_id=unit_id,
                main_board_serial=cohort.main_board_serial,
                outcome=outcome,
                exclusion_reason=None,
                finished_at_utc=finished_at,
                outside_period=not window.start_utc <= finished_at < window.end_utc,
                missing_duration=missing_duration,
                total_ms=total_ms,
                run_count=len(qualifying),
                active_run_count=active_count,
                fallback_run_count=fallback_count,
                **shared,
            )
        )
    return tuple(records)


def summarize_unit_test_time(
    cohorts: Sequence[CohortAssignment],
    projections: Sequence[UnitStatusProjection],
    run_rows: Sequence[Sequence[object]],
    query: UnitTestTimeQuery,
    window: ActivityWindow,
    *,
    incomplete: bool,
) -> UnitTestTimeMetrics:
    records = summarize_finished_unit_cohort(cohorts, projections, run_rows, query, window)
    excluded = Counter()
    finished = Counter()
    units: list[UnitTestTimeItem] = []
    for record in records:
        if (
            record.outcome is not None
            and record.exclusion_reason != "run_in_progress"
            and record.finished_at_utc is not None
            and not record.outside_period
        ):
            finished[record.outcome] += 1
        if record.exclusion_reason is not None:
            excluded[record.exclusion_reason] += 1
        elif record.missing_duration:
            excluded["missing_duration"] += 1
        elif record.outside_period:
            excluded["outside_period"] += 1
        elif record.outcome is not None and record.finished_at_utc is not None:
            units.append(
                UnitTestTimeItem(
                    unit_id=record.unit_id,
                    main_board_serial=record.main_board_serial,
                    outcome=record.outcome,
                    finished_at_utc=record.finished_at_utc,
                    total_ms=record.total_ms,
                    run_count=record.run_count,
                    active_run_count=record.active_run_count,
                    fallback_run_count=record.fallback_run_count,
                )
            )
    ordered = tuple(
        sorted(units, key=lambda item: (-item.finished_at_utc.timestamp(), item.unit_id))
    )
    return UnitTestTimeMetrics(
        units=ordered,
        finished=FinishedUnitCounts(
            passed=finished["passed"], unrecoverable=finished["unrecoverable"]
        ),
        excluded={key: excluded[key] for key in EXCLUDED_KEYS},
        incomplete=incomplete,
    )


def read_finished_unit_cohort(
    cursor,
    query: UnitTestTimeQuery | UnitOutcomesWeeklyQuery,
    window: ActivityWindow,
    *,
    use_tested_activity_cohort: bool = False,
) -> FinishedUnitCohort:
    cohort_sql = COHORT_SQL if use_tested_activity_cohort else UNIT_TEST_TIME_COHORT_SQL
    cohort_params = (
        (window.start_utc, window.end_utc, *_cohort_params(query, window)[:4])
        if use_tested_activity_cohort
        else _cohort_params(query, window)
    )
    cohort_rows = cursor.execute(cohort_sql, cohort_params).fetchmany(UNIT_STATUS_COHORT_CAP + 1)
    incomplete = len(cohort_rows) > UNIT_STATUS_COHORT_CAP
    cohorts: list[CohortAssignment] = []
    cohort_activity: dict[int, datetime] = {}
    for row in cohort_rows[:UNIT_STATUS_COHORT_CAP]:
        if (
            len(row) != 6
            or not isinstance(row[2], str)
            or not row[2]
            or not isinstance(row[3], str)
            or not row[3]
            or not isinstance(row[4], str)
            or not row[4]
        ):
            raise ReportingError("schema_incompatible")
        assignment_id = _positive_int(row[0])
        cohort_activity[assignment_id] = _utc(row[5])
        cohorts.append(
            CohortAssignment(
                assignment_id=assignment_id,
                unit_id=_positive_int(row[1]),
                main_board_serial=row[2],
                switch_serial=row[3],
                switch_model=row[4],
            )
        )
    if not cohorts:
        return FinishedUnitCohort(records=(), incomplete=incomplete)
    projections, projection_incomplete = read_unit_status_projections(cursor, cohorts)
    if use_tested_activity_cohort:
        projections = filter_unit_status_projections(projections, query)
        included_unit_ids = {projection.unit_id for projection in projections}
        cohorts = [cohort for cohort in cohorts if cohort.unit_id in included_unit_ids]
        if not cohorts:
            return FinishedUnitCohort(records=(), incomplete=incomplete or projection_incomplete)
    timing_query = build_unit_timing_query(tuple(item.unit_id for item in cohorts))
    timing_rows = cursor.execute(*timing_query).fetchmany(UNIT_STATUS_RUN_CAP + 1)
    timing_incomplete = len(timing_rows) > UNIT_STATUS_RUN_CAP
    records = summarize_finished_unit_cohort(
        cohorts,
        projections,
        timing_rows[:UNIT_STATUS_RUN_CAP],
        query,
        window,
        cohort_activity,
    )
    latest_run_incomplete = False
    if isinstance(query, UnitTestTimeQuery) and not use_tested_activity_cohort:
        latest_run_filters: dict[int, LatestRunFilters] = {}
        if query.station is not None or query.operator is not None:
            eligible_ids = tuple(
                record.unit_id
                for record in records
                if record.outcome is not None
                and record.exclusion_reason != "run_in_progress"
                and record.finished_at_utc is not None
                and not record.outside_period
            )
            if eligible_ids:
                latest_sql = build_latest_run_filters_query(eligible_ids, query.purposes)
                latest_rows = cursor.execute(*latest_sql).fetchmany(UNIT_STATUS_COHORT_CAP + 1)
                latest_run_incomplete = len(latest_rows) > UNIT_STATUS_COHORT_CAP
                latest_run_filters = parse_latest_run_filters(
                    latest_rows[:UNIT_STATUS_COHORT_CAP], set(eligible_ids)
                )
        records = filter_finished_unit_records(records, query, latest_run_filters)
    return FinishedUnitCohort(
        records=records,
        incomplete=incomplete
        or projection_incomplete
        or timing_incomplete
        or latest_run_incomplete,
    )


def read_unit_test_time(
    cursor, query: UnitTestTimeQuery, window: ActivityWindow
) -> UnitTestTimeMetrics:
    cohort = read_finished_unit_cohort(cursor, query, window)
    if not cohort.records:
        return UnitTestTimeMetrics(
            units=(),
            finished=FinishedUnitCounts(passed=0, unrecoverable=0),
            excluded=dict.fromkeys(EXCLUDED_KEYS, 0),
            incomplete=cohort.incomplete,
        )
    excluded = Counter()
    finished = Counter()
    units: list[UnitTestTimeItem] = []
    for record in cohort.records:
        if (
            record.outcome is not None
            and record.exclusion_reason != "run_in_progress"
            and record.finished_at_utc is not None
            and not record.outside_period
        ):
            finished[record.outcome] += 1
        if record.exclusion_reason is not None:
            excluded[record.exclusion_reason] += 1
        elif record.missing_duration:
            excluded["missing_duration"] += 1
        elif record.outside_period:
            excluded["outside_period"] += 1
        elif record.outcome is not None and record.finished_at_utc is not None:
            units.append(
                UnitTestTimeItem(
                    record.unit_id,
                    record.main_board_serial,
                    record.outcome,
                    record.finished_at_utc,
                    record.total_ms,
                    record.run_count,
                    record.active_run_count,
                    record.fallback_run_count,
                )
            )
    return UnitTestTimeMetrics(
        units=tuple(
            sorted(units, key=lambda item: (-item.finished_at_utc.timestamp(), item.unit_id))
        ),
        finished=FinishedUnitCounts(
            passed=finished["passed"], unrecoverable=finished["unrecoverable"]
        ),
        excluded={key: excluded[key] for key in EXCLUDED_KEYS},
        incomplete=cohort.incomplete,
    )
