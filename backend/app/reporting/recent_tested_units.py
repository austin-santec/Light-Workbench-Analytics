"""Bounded detail rows for the Overview's recently tested units table."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal

from app.reporting.adapter import ReportingError
from app.reporting.channel_activity import ActivityWindow
from app.reporting.models import RecentTestedUnitsQuery
from app.reporting.unit_status import UNIT_STATUS_COHORT_CAP, UnitStatus
from app.reporting.unit_test_time import (
    FinishedOutcome,
    FinishedUnitRecord,
    build_latest_run_filters_query,
    parse_latest_run_filters,
    read_finished_unit_cohort,
)

RECENT_TESTED_UNIT_CAP = 100


@dataclass(frozen=True)
class RecentTestedUnit:
    unit_id: int
    main_board_serial: str
    switch_model: str
    wavelength_mode: str
    channel_count: int | None
    station_number: int | None
    last_activity_utc: datetime
    latest_run_started_at_utc: datetime
    latest_run_ended_at_utc: datetime | None
    run_in_progress: bool
    qualifying_run_count: int
    status: UnitStatus
    finished_outcome: FinishedOutcome | None
    failing_channels: int
    worst_il_db: Decimal | None
    worst_il_wavelength_nm: int | None
    worst_il_over_limit: bool | None
    too_good_channels: int = 0


@dataclass(frozen=True)
class RecentTestedUnitsMetrics:
    units: tuple[RecentTestedUnit, ...]
    truncated: bool
    incomplete: bool


def _ordered_records(records: Sequence[FinishedUnitRecord]) -> list[FinishedUnitRecord]:
    if any(record.newest_cohort_activity_utc is None for record in records):
        raise ReportingError("schema_incompatible")
    return sorted(
        records,
        key=lambda record: (
            -record.newest_cohort_activity_utc.timestamp(),  # type: ignore[union-attr]
            record.unit_id,
        ),
    )


def _worst_il(record: FinishedUnitRecord) -> tuple[Decimal, int] | None:
    worst: tuple[Decimal, int] | None = None
    for reading in record.effective_readings:
        for loss, wavelength in (
            (reading.wavelength_1_il_db, reading.wavelength_1_nm),
            (reading.wavelength_2_il_db, reading.wavelength_2_nm),
        ):
            candidate = (loss, wavelength)
            if (
                worst is None
                or candidate[0] > worst[0]
                or (candidate[0] == worst[0] and candidate[1] < worst[1])
            ):
                worst = candidate
    return worst


def summarize_recent_tested_units(
    records: Sequence[FinishedUnitRecord],
    station_rows: Sequence[Sequence[object]],
    *,
    incomplete: bool,
) -> RecentTestedUnitsMetrics:
    ordered = _ordered_records(records)
    truncated = len(ordered) > RECENT_TESTED_UNIT_CAP
    listed = ordered[:RECENT_TESTED_UNIT_CAP]
    unit_ids = {record.unit_id for record in listed}
    latest_run_filters = parse_latest_run_filters(station_rows, unit_ids)
    units: list[RecentTestedUnit] = []
    for record in listed:
        if (
            record.switch_model is None
            or record.wavelength_mode not in {"SM", "MM"}
            or record.newest_cohort_activity_utc is None
            or record.latest_run_started_at_utc is None
            or record.run_count < 1
            or record.status is None
            or record.unit_id not in latest_run_filters
        ):
            raise ReportingError("schema_incompatible")
        worst = _worst_il(record)
        reported_worst = None if record.fail_limit is None else worst
        units.append(
            RecentTestedUnit(
                unit_id=record.unit_id,
                main_board_serial=record.main_board_serial,
                switch_model=record.switch_model,
                wavelength_mode=record.wavelength_mode,
                channel_count=record.channel_count,
                station_number=latest_run_filters[record.unit_id].station,
                last_activity_utc=record.newest_cohort_activity_utc,
                latest_run_started_at_utc=record.latest_run_started_at_utc,
                latest_run_ended_at_utc=record.latest_run_ended_at_utc,
                run_in_progress=record.run_in_progress,
                qualifying_run_count=record.run_count,
                status=record.status,
                finished_outcome=record.outcome,
                failing_channels=record.failing_channel_count,
                worst_il_db=None if reported_worst is None else reported_worst[0],
                worst_il_wavelength_nm=(None if reported_worst is None else reported_worst[1]),
                worst_il_over_limit=(
                    None if reported_worst is None else reported_worst[0] > record.fail_limit
                ),
                too_good_channels=len(record.too_good_channels),
            )
        )
    return RecentTestedUnitsMetrics(tuple(units), truncated, incomplete)


def read_recent_tested_units(
    cursor, query: RecentTestedUnitsQuery, window: ActivityWindow
) -> RecentTestedUnitsMetrics:
    cohort = read_finished_unit_cohort(cursor, query, window, use_tested_activity_cohort=True)
    ordered = _ordered_records(cohort.records)
    listed = ordered[:RECENT_TESTED_UNIT_CAP]
    if not listed:
        return RecentTestedUnitsMetrics((), False, cohort.incomplete)
    latest_query = build_latest_run_filters_query(
        tuple(record.unit_id for record in listed), query.purposes
    )
    station_rows = cursor.execute(*latest_query).fetchmany(UNIT_STATUS_COHORT_CAP + 1)
    station_overflow = len(station_rows) > UNIT_STATUS_COHORT_CAP
    return summarize_recent_tested_units(
        cohort.records,
        station_rows[:UNIT_STATUS_COHORT_CAP],
        incomplete=cohort.incomplete or station_overflow,
    )
