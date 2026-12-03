"""Offline recent-tested-unit tests. No test opens a database connection."""

import hashlib
from datetime import UTC, datetime, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.api import ReportingAccess, get_extracted_at_utc, get_reporting_access
from app.reporting.adapter import ReportingError
from app.reporting.channel_activity import ActivityWindow
from app.reporting.models import RecentTestedUnitsQuery
from app.reporting.recent_tested_units import (
    RECENT_TESTED_UNIT_CAP,
    RecentTestedUnit,
    RecentTestedUnitsMetrics,
    read_recent_tested_units,
    summarize_recent_tested_units,
)
from app.reporting.unit_status import (
    COHORT_SQL,
    CohortAssignment,
    FailingChannel,
    ProjectionMeasurement,
    UnitStatusProjection,
)
from app.reporting.unit_test_time import (
    UNIT_TEST_TIME_COHORT_SQL,
    FinishedUnitCohort,
    FinishedUnitRecord,
    build_unit_timing_query,
    summarize_finished_unit_cohort,
)
from app.schemas import RecentTestedUnitResponse

BASE = datetime(2026, 12, 3, 20, tzinfo=UTC)
WINDOW = ActivityWindow(BASE - timedelta(days=30), BASE + timedelta(seconds=1), True)


def reading(channel=1, first="1.2500", second="2.7500"):
    return ProjectionMeasurement(
        channel,
        10,
        100,
        channel,
        channel,
        1,
        1310,
        Decimal(first),
        1550,
        Decimal(second),
        BASE,
    )


def record(
    unit_id,
    *,
    activity=None,
    status="passing",
    outcome="passed",
    ended=None,
    in_progress=False,
    failing=0,
    readings=(),
    too_good_channels=(),
):
    return FinishedUnitRecord(
        unit_id=unit_id,
        main_board_serial=f"DEMO-UNIT-{unit_id:03d}",
        outcome=outcome,
        exclusion_reason=None if outcome else status,
        finished_at_utc=BASE - timedelta(days=40) if outcome else None,
        outside_period=bool(outcome),
        missing_duration=False,
        total_ms=100,
        run_count=2,
        active_run_count=1,
        fallback_run_count=1,
        switch_model="OSX-150",
        wavelength_mode="SM",
        channel_count=48,
        effective_readings=tuple(readings),
        fail_limit=Decimal("2.5000"),
        newest_cohort_activity_utc=activity or BASE,
        latest_run_started_at_utc=BASE - timedelta(minutes=5),
        latest_run_ended_at_utc=None if in_progress else (ended or BASE),
        run_in_progress=in_progress,
        status=status,
        failing_channel_count=failing,
        too_good_channels=tuple(too_good_channels),
    )


def test_unfinished_statuses_open_run_and_outside_finish_are_listed():
    records = (
        record(1, status="failing_recovery_available", outcome=None, failing=2),
        record(2, status="failing_needs_analysis", outcome=None, failing=1),
        record(3, status="review_required", outcome=None),
        record(4, status="not_evaluated", outcome=None, in_progress=True),
        record(5),
    )
    result = summarize_recent_tested_units(
        records,
        tuple((item.unit_id, item.unit_id, "DEMO-OPERATOR") for item in records),
        incomplete=False,
    )
    assert [item.unit_id for item in result.units] == [1, 2, 3, 4, 5]
    assert result.units[3].run_in_progress is True
    assert result.units[3].latest_run_ended_at_utc is None
    assert result.units[4].finished_outcome == "passed"


def test_ordering_ties_truncation_worst_il_and_failing_channels():
    records = tuple(
        record(
            index,
            activity=BASE - timedelta(minutes=index // 2),
            status="failing_needs_analysis",
            outcome=None,
            failing=1,
            readings=(reading(1, "2.5000", "2.7500"),),
            too_good_channels=(2, 4),
        )
        for index in range(1, RECENT_TESTED_UNIT_CAP + 2)
    )
    listed = sorted(
        records, key=lambda item: (-item.newest_cohort_activity_utc.timestamp(), item.unit_id)
    )[:RECENT_TESTED_UNIT_CAP]
    result = summarize_recent_tested_units(
        records,
        tuple((item.unit_id, 7, "DEMO-OPERATOR") for item in listed),
        incomplete=True,
    )
    assert len(result.units) == 100
    assert result.truncated is True and result.incomplete is True
    assert [item.unit_id for item in result.units[:2]] == [1, 2]
    assert result.units[0].failing_channels == 1
    assert result.units[0].too_good_channels == 2
    assert result.units[0].worst_il_db == Decimal("2.7500")
    assert result.units[0].worst_il_wavelength_nm == 1550
    assert result.units[0].worst_il_over_limit is True


def test_latest_run_and_count_span_assignments_and_projection_fields_are_exposed():
    cohort = CohortAssignment(10, 1, "DEMO-UNIT-001", "DEMO-SWITCH", "OSX-150")
    projection = UnitStatusProjection(
        unit_id=1,
        main_board_serial=cohort.main_board_serial,
        assignment_id=10,
        switch_serial=cohort.switch_serial,
        switch_model=cohort.switch_model,
        context_run_id=2,
        channel_count=48,
        status="failing_needs_analysis",
        failing_channels=(FailingChannel(2, 9, Decimal("3"), Decimal("1")),),
        latest_analysis=None,
        review_reasons=(),
        too_good_channels=(3, 7),
        wavelength_mode="SM",
        effective_readings=(reading(),),
        fail_limit=Decimal("2.5000"),
    )
    runs = (
        (
            1,
            1,
            9,
            "production",
            BASE - timedelta(days=2),
            BASE - timedelta(days=2),
            "included",
            None,
            "confirmed",
            10,
            10,
        ),
        (
            2,
            1,
            10,
            "production",
            BASE - timedelta(hours=1),
            None,
            "pending",
            None,
            None,
            None,
            None,
        ),
        (3, 1, 10, "engineering", BASE, BASE, "included", None, "confirmed", 10, 10),
    )
    result = summarize_finished_unit_cohort(
        (cohort,),
        (projection,),
        runs,
        RecentTestedUnitsQuery(),
        WINDOW,
        {10: BASE},
    )[0]
    assert result.run_count == 2
    assert result.latest_run_started_at_utc == BASE - timedelta(hours=1)
    assert result.latest_run_ended_at_utc is None and result.run_in_progress is True
    assert result.status == "failing_needs_analysis"
    assert result.failing_channel_count == 1
    assert result.too_good_channels == (3, 7)


def test_existing_hashed_sql_is_unchanged_and_d16_cohort_is_reused():
    assert hashlib.sha256(UNIT_TEST_TIME_COHORT_SQL.encode()).hexdigest() == (
        "7b2858dc9b3eed765201dcbed242d45faf8fb1889b19dd7728f79403162c0f7c"
    )
    assert hashlib.sha256(build_unit_timing_query((10, 11))[0].encode()).hexdigest() == (
        "293e477eba39fe7ff11e08e350aeff2a07aa5fc5e0372f67f7f0f29eaf12a8aa"
    )
    assert "MAX(m.written_at_utc) AS newest_cohort_activity_utc" in COHORT_SQL


class NoQueryCursor:
    def execute(self, *_args):
        raise AssertionError("follow-up queries must be skipped")


def test_empty_cohort_skips_follow_up_queries(monkeypatch):
    monkeypatch.setattr(
        "app.reporting.recent_tested_units.read_finished_unit_cohort",
        lambda cursor, query, window, **kwargs: FinishedUnitCohort((), True),
    )
    result = read_recent_tested_units(NoQueryCursor(), RecentTestedUnitsQuery(), WINDOW)
    assert result == RecentTestedUnitsMetrics((), False, True)


def test_bad_rows_and_response_invariants_fail_closed():
    with pytest.raises(ReportingError, match="schema_incompatible"):
        summarize_recent_tested_units((record(1),), (), incomplete=False)
    valid = {
        "unit_id": 1,
        "main_board_serial": "DEMO-UNIT-001",
        "switch_model": "OSX-150",
        "wavelength_mode": "SM",
        "channel_count": 48,
        "station_number": 1,
        "last_activity_utc": BASE,
        "latest_run_started_at_utc": BASE,
        "latest_run_ended_at_utc": BASE,
        "run_in_progress": False,
        "qualifying_run_count": 1,
        "status": "passing",
        "finished_outcome": "passed",
        "failing_channels": 0,
        "too_good_channels": 0,
        "worst_il_db": None,
        "worst_il_wavelength_nm": None,
        "worst_il_over_limit": None,
    }
    with pytest.raises(ValidationError):
        RecentTestedUnitResponse.model_validate(valid | {"status": "review_required"})
    with pytest.raises(ValidationError):
        RecentTestedUnitResponse.model_validate(valid | {"worst_il_db": "1.0000"})


class FakeRepository:
    def __init__(self, result=None, error=None):
        self.result, self.error, self.calls = result, error, []

    def get_recent_tested_units(self, query, boundaries):
        self.calls.append((query, boundaries))
        if self.error:
            raise self.error
        return self.result


def connected_metrics():
    return RecentTestedUnitsMetrics(
        (
            RecentTestedUnit(
                1,
                "DEMO-UNIT-001",
                "OSX-150",
                "SM",
                48,
                2,
                BASE,
                BASE - timedelta(minutes=1),
                BASE,
                False,
                1,
                "passing",
                "passed",
                0,
                Decimal("2.4000"),
                1550,
                False,
            ),
        ),
        False,
        False,
    )


def test_not_connected_connected_rejected_params_and_sanitized_503(client, application):
    path = "/api/v1/reporting/recent-tested-units"
    assert client.get(path).json() == {"data_source": "not_connected"}
    fake = FakeRepository(connected_metrics())
    application.dependency_overrides[get_reporting_access] = lambda: ReportingAccess(
        fake, "verified"
    )
    application.dependency_overrides[get_extracted_at_utc] = lambda: BASE
    with TestClient(application) as connected:
        response = connected.get(
            path,
            params={
                "period": "custom",
                "start_date": "2026-11-01",
                "end_date": "2026-11-13",
            },
        )
    assert response.status_code == 200
    assert response.json()["units"][0]["worst_il_db"] == "2.4000"
    assert response.json()["units"][0]["too_good_channels"] == 0
    assert response.json()["period"]["end_date"] == "2026-11-13"
    assert fake.calls[0][0].period == "custom"
    for params in (
        {"period": "all_time"},
        {"unexpected": "DEMO"},
        [("purpose", "production"), ("purpose", "production")],
    ):
        with TestClient(application) as connected:
            assert connected.get(path, params=params).status_code == 422
    application.dependency_overrides[get_reporting_access] = lambda: ReportingAccess(
        FakeRepository(error=ReportingError("query_timeout")), "verified"
    )
    with TestClient(application) as failed:
        response = failed.get(path)
    assert response.status_code == 503 and response.json() == {"code": "query_timeout"}
