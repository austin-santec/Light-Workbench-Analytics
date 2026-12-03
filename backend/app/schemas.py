"""Transport models, deliberately independent of frontend presentation contracts."""

import re
from datetime import UTC, date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from enum import StrEnum
from typing import Annotated, Literal, Self

from pydantic import (
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    PlainSerializer,
    StringConstraints,
    field_validator,
    model_validator,
)


def _decimal_json_number(value: Decimal) -> float:
    return float(value.quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP))


JsonDecimal = Annotated[
    Decimal,
    PlainSerializer(_decimal_json_number, return_type=float, when_used="json"),
]
FourPlaceDecimalString = Annotated[str, StringConstraints(pattern=r"^-?\d+\.\d{4}$")]
OperatorFilter = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
]
PeriodKey = Literal["today", "yesterday", "this_week", "last_30_days", "custom"]


class PeriodDateQueryParams(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    start_date: date | None = None
    end_date: date | None = None

    @field_validator("start_date", "end_date", mode="before")
    @classmethod
    def strict_iso_date(cls, value: object) -> object:
        if value is not None and (
            not isinstance(value, str) or re.fullmatch(r"\d{4}-\d{2}-\d{2}", value) is None
        ):
            raise ValueError("Date must use YYYY-MM-DD")
        return value

    @model_validator(mode="after")
    def paired_dates(self) -> Self:
        if (self.start_date is None) != (self.end_date is None):
            raise ValueError("Both start_date and end_date are required together")
        return self


class SelectedPeriodQueryParams(PeriodDateQueryParams):
    period: PeriodKey = "last_30_days"

    @model_validator(mode="after")
    def dates_match_period(self) -> Self:
        has_dates = self.start_date is not None and self.end_date is not None
        if (self.period == "custom") != has_dates:
            raise ValueError("Dates must be set if and only if period is custom")
        return self


class HealthResponse(BaseModel):
    status: Literal["alive"] = "alive"
    scope: Literal["process_only"] = "process_only"


class SystemInfo(BaseModel):
    service: str
    service_version: str
    api_version: Literal["v1"] = "v1"
    environment: Literal["development", "test"]
    stage: Literal["development_foundation"] = "development_foundation"
    data_source: Literal["not_connected"] = "not_connected"


class RunPurpose(StrEnum):
    PRODUCTION = "production"
    ENGINEERING = "engineering"
    TRAINING = "training"
    CALIBRATION = "calibration"


class DemoModel(StrEnum):
    A = "DEMO-MODEL-A"
    B = "DEMO-MODEL-B"


class DemoRun(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    run_id: str = Field(pattern=r"^DEMO-RUN-\d{4}$")
    unit_id: str = Field(pattern=r"^DEMO-UNIT-\d{4}$")
    switch_id: str = Field(pattern=r"^DEMO-SWITCH-\d{4}$")
    model: DemoModel
    purpose: RunPurpose
    started_at: AwareDatetime

    @field_validator("started_at")
    @classmethod
    def normalize_utc(cls, value: AwareDatetime) -> AwareDatetime:
        return value.astimezone(UTC)


class DemoRunQuery(BaseModel):
    model_config = ConfigDict(extra="forbid")

    purpose: RunPurpose | None = None
    model: DemoModel | None = None
    limit: int = Field(default=20, ge=1, le=100)
    offset: int = Field(default=0, ge=0, le=10000)


class Pagination(BaseModel):
    limit: int = Field(ge=1, le=100)
    offset: int = Field(ge=0, le=10000)
    total: int = Field(ge=0)
    has_more: bool


class DemoRunsResponse(BaseModel):
    synthetic: Literal[True] = True
    items: list[DemoRun]
    pagination: Pagination


class RunActivityQueryParams(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    started_from: AwareDatetime
    started_before: AwareDatetime
    purpose: RunPurpose | None = None
    wavelength_mode: Literal["SM", "MM"] | None = None
    switch_model: str | None = None


class TestTimeByConfigurationQueryParams(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    started_from: AwareDatetime
    started_before: AwareDatetime
    purpose: RunPurpose | None = None
    wavelength_mode: Literal["SM", "MM"] | None = None


class ReportingFilterQueryParams(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    switch_model: str | None = None
    wavelength_mode: Literal["SM", "MM"] | None = None
    channel_count: int | None = None
    station: int | None = None
    operator: OperatorFilter | None = None


class ChannelActivityQueryParams(ReportingFilterQueryParams, PeriodDateQueryParams):
    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class ReplacementActivityQueryParams(PeriodDateQueryParams):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    switch_model: str | None = None


class UnitStatusQueryParams(ReportingFilterQueryParams, SelectedPeriodQueryParams):
    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class UnitTestTimeQueryParams(ReportingFilterQueryParams, SelectedPeriodQueryParams):
    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class RecentFinishedUnitsQueryParams(UnitTestTimeQueryParams):
    pass


class RecentTestedUnitsQueryParams(UnitTestTimeQueryParams):
    pass


class FailureKpisQueryParams(UnitTestTimeQueryParams):
    pass


class UnitOutcomesWeeklyQueryParams(ReportingFilterQueryParams):
    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class RecommendationUsageQueryParams(ReportingFilterQueryParams, SelectedPeriodQueryParams):
    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class StationSummaryQueryParams(ReportingFilterQueryParams, SelectedPeriodQueryParams):
    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class ChannelFailuresQueryParams(ReportingFilterQueryParams, SelectedPeriodQueryParams):
    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class FailureConcentrationQueryParams(ReportingFilterQueryParams, SelectedPeriodQueryParams):
    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class FailureWavelengthsQueryParams(ReportingFilterQueryParams, SelectedPeriodQueryParams):
    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class RunActivityWindow(BaseModel):
    started_from: AwareDatetime
    started_before: AwareDatetime


class RunActivityFilters(BaseModel):
    purpose: RunPurpose | None
    wavelength_mode: Literal["SM", "MM"] | None
    switch_model: str | None


class TestTimeByConfigurationFilters(BaseModel):
    purpose: RunPurpose | None
    wavelength_mode: Literal["SM", "MM"] | None


class DurationStatisticsResponse(BaseModel):
    n: int = Field(ge=0)
    mean: float | None
    median: float | None
    p90: float | None
    sample_state: Literal["no_data", "small_sample", "ok"]


class StoppedStatisticsResponse(BaseModel):
    n: int = Field(ge=0)
    mean: float | None
    sample_state: Literal["no_data", "small_sample", "ok"]


class RunCountsResponse(BaseModel):
    count_basis: Literal["runs_started_in_window_not_units"] = "runs_started_in_window_not_units"
    total: int = Field(ge=0)
    by_run_purpose: dict[RunPurpose, int]
    by_completion_status: dict[Literal["in_progress", "complete", "stopped", "failed"], int]


class RunTimingResponse(BaseModel):
    open_runs: int = Field(ge=0)
    by_quality: dict[
        Literal[
            "confirmed",
            "checkpoint_estimate",
            "partial",
            "provisional",
            "unavailable",
        ],
        int,
    ]
    active_seconds: DurationStatisticsResponse
    elapsed_seconds: DurationStatisticsResponse
    stopped_seconds: StoppedStatisticsResponse
    flagged_over_90_min: int = Field(ge=0)


class RunActivityConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    window: RunActivityWindow
    filters: RunActivityFilters
    incomplete: bool
    runs: RunCountsResponse
    timing: RunTimingResponse


class RunActivityNotConnectedResponse(BaseModel):
    data_source: Literal["not_connected"] = "not_connected"


class QuerySchemaObjectResponse(BaseModel):
    name: str
    kind: Literal["table", "view"]
    columns: list[str]


class QuerySchemaConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    source: Literal["reviewed_grant_contract"] = "reviewed_grant_contract"
    objects: list[QuerySchemaObjectResponse]


QuerySql = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=20_000),
]


class QueryExecuteRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    sql: QuerySql


class QueryResultColumnResponse(BaseModel):
    name: str
    type: Literal[
        "integer",
        "decimal",
        "float",
        "string",
        "boolean",
        "datetime",
        "date",
        "time",
        "binary",
        "other",
    ]


class QueryExecuteConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    executed_at_utc: AwareDatetime
    elapsed_ms: int = Field(ge=0)
    columns: list[QueryResultColumnResponse]
    rows: list[list[object]]
    row_count: int = Field(ge=0)
    truncated: bool
    multiple_result_sets: bool


class StatementRejectedResponse(BaseModel):
    code: Literal["statement_rejected"] = "statement_rejected"
    reason: str


class QueryFailedResponse(BaseModel):
    code: Literal["query_failed"] = "query_failed"
    sql_error_number: int | None
    message: str


class ConfigurationTestTimeResponse(BaseModel):
    switch_model: str = Field(min_length=1, max_length=30)
    wavelength_mode: Literal["SM", "MM"]
    front_panel_channel_count: int | None = Field(default=None, gt=0)
    runs: int = Field(ge=0)
    open_runs: int = Field(ge=0)
    elapsed_seconds: DurationStatisticsResponse
    active_seconds: DurationStatisticsResponse
    confirmed_timing_runs: int = Field(ge=0)
    unavailable_timing_runs: int = Field(ge=0)
    seconds_per_channel: float | None = Field(default=None, ge=0)
    flagged_over_90_min: int = Field(ge=0)


class TestTimeByConfigurationConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    window: RunActivityWindow
    filters: TestTimeByConfigurationFilters
    incomplete: bool
    configurations: list[ConfigurationTestTimeResponse]


class ChannelActivityFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    purpose: list[RunPurpose]
    switch_model: str | None
    wavelength_mode: Literal["SM", "MM"] | None
    channel_count: int | None
    station: int | None
    operator: str | None


class ChannelActivityCountsResponse(BaseModel):
    channels_tested: int = Field(ge=0)
    attempts: int = Field(ge=0)
    units: int = Field(ge=0)
    runs: int = Field(ge=0)
    extra_candidate_attempts: int = Field(ge=0)
    excluded_unknown_boundary: int = Field(ge=0)


class ChannelActivityPeriodResponse(ChannelActivityCountsResponse):
    model_config = ConfigDict(extra="forbid")

    start_utc: AwareDatetime
    end_utc: AwareDatetime
    partial: bool


class CustomChannelActivityPeriodResponse(ChannelActivityPeriodResponse):
    start_date: date
    end_date: date


class ChannelActivityDayResponse(ChannelActivityPeriodResponse):
    date: date


class ChannelActivityConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    filters: ChannelActivityFilters
    periods: dict[
        PeriodKey,
        ChannelActivityPeriodResponse | CustomChannelActivityPeriodResponse,
    ]
    daily: list[ChannelActivityDayResponse]
    incomplete: bool


class FailureRateCountsResponse(BaseModel):
    failed: int = Field(ge=0)
    observed: int = Field(ge=0)
    rate: float | None = Field(default=None, ge=0, le=1)
    unknown_criteria: int = Field(ge=0)


class FailureRatePeriodResponse(FailureRateCountsResponse):
    model_config = ConfigDict(extra="forbid")

    start_utc: AwareDatetime
    end_utc: AwareDatetime
    partial: bool


class CustomFailureRatePeriodResponse(FailureRatePeriodResponse):
    start_date: date
    end_date: date


class FailureRateDayResponse(FailureRatePeriodResponse):
    date: date


class FailureRateConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    filters: ChannelActivityFilters
    classification_rule: Literal["strict >, run limit snapshot"] = "strict >, run limit snapshot"
    periods: dict[
        PeriodKey,
        FailureRatePeriodResponse | CustomFailureRatePeriodResponse,
    ]
    daily: list[FailureRateDayResponse]
    incomplete: bool


class ReplacementActivityFilters(BaseModel):
    switch_model: str | None


class ReplacementActivityCountsResponse(BaseModel):
    events: int = Field(ge=0)
    channels_replaced: int = Field(ge=0)
    units: int = Field(ge=0)
    events_per_unit: float | None = Field(default=None, ge=0)
    from_recommendation: int = Field(ge=0)
    related_run_not_current: int = Field(ge=0)


class ReplacementActivityPeriodResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    start_utc: AwareDatetime
    end_utc: AwareDatetime
    partial: bool
    by_attribution: dict[
        Literal["all", "production", "engineering", "training", "calibration", "unattributed"],
        ReplacementActivityCountsResponse,
    ]


class CustomReplacementActivityPeriodResponse(ReplacementActivityPeriodResponse):
    start_date: date
    end_date: date


class ReplacementActivityDayResponse(ReplacementActivityPeriodResponse):
    date: date


class ReplacementActivityConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    filters: ReplacementActivityFilters
    periods: dict[
        PeriodKey,
        ReplacementActivityPeriodResponse | CustomReplacementActivityPeriodResponse,
    ]
    daily: list[ReplacementActivityDayResponse]
    administrative_exclusions: int = Field(ge=0)
    incomplete: bool


class UnitStatusPeriodResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: PeriodKey
    start_utc: AwareDatetime
    end_utc: AwareDatetime
    partial: bool
    start_date: date | None = None
    end_date: date | None = None

    @model_validator(mode="after")
    def valid_period(self) -> Self:
        has_dates = self.start_date is not None and self.end_date is not None
        if (self.key == "custom") != has_dates:
            raise ValueError("Dates must be set if and only if key is custom")
        if self.start_utc > self.end_utc:
            raise ValueError("Period start must not follow period end")
        if self.start_utc == self.end_utc and not (
            self.partial and (self.key == "today" or self.start_date == self.end_date)
        ):
            raise ValueError("Only a partial today period may have zero width")
        return self


class UnitStatusFilters(ChannelActivityFilters):
    model_config = ConfigDict(extra="forbid")


class UnitStatusCounts(BaseModel):
    cohort_units: int = Field(ge=0)
    review_required: int = Field(ge=0)
    not_evaluated: int = Field(ge=0)
    passing: int = Field(ge=0)
    failing_recovery_available: int = Field(ge=0)
    failing_needs_analysis: int = Field(ge=0)
    failing_no_measured_recovery: int = Field(ge=0)


class UnitStatusFailingChannel(BaseModel):
    logical_channel: int = Field(gt=0)
    effective_port: int = Field(gt=0)
    wavelength_1_il_db: JsonDecimal
    wavelength_2_il_db: JsonDecimal


class UnitStatusLatestAnalysis(BaseModel):
    analysis_id: int = Field(gt=0)
    result_status: str
    analyzed_at_utc: AwareDatetime
    current: bool
    unused_recommendations: int = Field(ge=0)


class UnitStatusItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    unit_id: int = Field(gt=0)
    main_board_serial: str
    assignment_id: int = Field(gt=0)
    switch_serial: str
    switch_model: str
    context_run_id: int | None = Field(default=None, gt=0)
    channel_count: int | None = Field(default=None, gt=0)
    status: Literal[
        "review_required",
        "not_evaluated",
        "passing",
        "failing_recovery_available",
        "failing_needs_analysis",
        "failing_no_measured_recovery",
    ]
    failing_channels: list[UnitStatusFailingChannel]
    latest_analysis: UnitStatusLatestAnalysis | None
    review_reasons: list[str]
    too_good_channels: list[int]

    @model_validator(mode="after")
    def too_good_channels_are_sorted_unique_and_in_range(self) -> Self:
        if self.too_good_channels != sorted(set(self.too_good_channels)):
            raise ValueError("Too-good channels must be sorted and unique")
        if any(channel < 1 for channel in self.too_good_channels):
            raise ValueError("Too-good channels must be positive")
        if self.channel_count is not None and any(
            channel > self.channel_count for channel in self.too_good_channels
        ):
            raise ValueError("Too-good channels must not exceed the channel count")
        return self


class UnitStatusConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitStatusPeriodResponse
    filters: ChannelActivityFilters
    classification_rule: Literal["strict >, run limit snapshot"] = "strict >, run limit snapshot"
    counts: UnitStatusCounts
    units: list[UnitStatusItem]
    incomplete: bool


class UnitTestTimePeriodResponse(UnitStatusPeriodResponse):
    pass


class UnitTestTimeFilters(ChannelActivityFilters):
    model_config = ConfigDict(extra="forbid")


class UnitTestTimeItemResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    unit_id: int = Field(gt=0)
    main_board_serial: str = Field(min_length=1)
    outcome: Literal["passed", "unrecoverable"]
    finished_at_utc: AwareDatetime
    total_ms: int = Field(ge=0)
    run_count: int = Field(gt=0)
    active_run_count: int = Field(ge=0)
    fallback_run_count: int = Field(ge=0)


class UnitTestTimeExcludedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    review_required: int = Field(ge=0)
    not_evaluated: int = Field(ge=0)
    failing_recovery_available: int = Field(ge=0)
    failing_needs_analysis: int = Field(ge=0)
    other_saved_result: int = Field(ge=0)
    run_in_progress: int = Field(ge=0)
    missing_duration: int = Field(ge=0)
    outside_period: int = Field(ge=0)


class UnitTestTimeFinishedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    passed: int = Field(ge=0)
    unrecoverable: int = Field(ge=0)


class UnitTestTimeConnectedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitTestTimePeriodResponse
    filters: UnitTestTimeFilters
    units: list[UnitTestTimeItemResponse]
    finished: UnitTestTimeFinishedResponse
    excluded: UnitTestTimeExcludedResponse
    incomplete: bool

    @model_validator(mode="after")
    def finished_counts_include_timed_units(self) -> Self:
        passed = sum(unit.outcome == "passed" for unit in self.units)
        unrecoverable = sum(unit.outcome == "unrecoverable" for unit in self.units)
        if (
            self.finished.passed < passed
            or self.finished.unrecoverable < unrecoverable
            or self.finished.passed + self.finished.unrecoverable < len(self.units)
        ):
            raise ValueError("Finished counts must include every timed unit")
        return self


class RecentFinishedUnitResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    unit_id: int = Field(gt=0)
    main_board_serial: str = Field(min_length=1)
    switch_model: str = Field(min_length=1)
    wavelength_mode: Literal["SM", "MM"]
    channel_count: int | None = Field(default=None, gt=0)
    station_number: int | None = Field(default=None, gt=0)
    finished_at_utc: AwareDatetime
    outcome: Literal["passed_no_replacement", "passed_after_replacement", "unrecoverable"]
    replaced_channels: int = Field(ge=0)
    failed_channels: int | None = Field(default=None, ge=0)
    failed_unknown: bool
    total_ms: int | None = Field(default=None, ge=0)
    worst_il_db: Decimal | None = None
    worst_il_wavelength_nm: int | None = Field(default=None, gt=0)
    worst_il_over_limit: bool | None = None


class RecentFinishedUnitsConnectedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitTestTimePeriodResponse
    filters: UnitTestTimeFilters
    units: list[RecentFinishedUnitResponse] = Field(max_length=100)
    truncated: bool
    incomplete: bool


class RecentTestedUnitResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    unit_id: int = Field(gt=0)
    main_board_serial: str = Field(min_length=1)
    switch_model: str = Field(min_length=1)
    wavelength_mode: Literal["SM", "MM"]
    channel_count: int | None = Field(default=None, gt=0)
    station_number: int | None = Field(default=None, gt=0)
    last_activity_utc: AwareDatetime
    latest_run_started_at_utc: AwareDatetime
    latest_run_ended_at_utc: AwareDatetime | None = None
    run_in_progress: bool
    qualifying_run_count: int = Field(ge=1)
    status: Literal[
        "review_required",
        "not_evaluated",
        "passing",
        "failing_recovery_available",
        "failing_needs_analysis",
        "failing_no_measured_recovery",
    ]
    finished_outcome: Literal["passed", "unrecoverable"] | None = None
    failing_channels: int = Field(ge=0)
    too_good_channels: int = Field(ge=0)
    worst_il_db: Decimal | None = None
    worst_il_wavelength_nm: int | None = Field(default=None, gt=0)
    worst_il_over_limit: bool | None = None

    @model_validator(mode="after")
    def consistent_status_and_worst_il(self) -> Self:
        if self.finished_outcome == "passed" and self.status != "passing":
            raise ValueError("Passed finished outcome requires passing status")
        if (
            self.finished_outcome == "unrecoverable"
            and self.status != "failing_no_measured_recovery"
        ):
            raise ValueError("Unrecoverable outcome requires no measured recovery status")
        worst_fields = (
            self.worst_il_db,
            self.worst_il_wavelength_nm,
            self.worst_il_over_limit,
        )
        if any(value is None for value in worst_fields) and not all(
            value is None for value in worst_fields
        ):
            raise ValueError("Worst IL fields must all be null or all be set")
        return self


class RecentTestedUnitsConnectedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    period: UnitTestTimePeriodResponse
    filters: UnitTestTimeFilters
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    units: list[RecentTestedUnitResponse] = Field(max_length=100)
    truncated: bool
    incomplete: bool

    @model_validator(mode="after")
    def units_are_ordered(self) -> Self:
        expected = sorted(
            self.units,
            key=lambda unit: (-unit.last_activity_utc.timestamp(), unit.unit_id),
        )
        if self.units != expected:
            raise ValueError("Units must be ordered by last activity then unit ID")
        return self


class FailureKpiUnitsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    finished: int = Field(ge=0)
    passed_no_replacement: int = Field(ge=0)
    passed_after_replacement: int = Field(ge=0)
    unrecoverable: int = Field(ge=0)
    replacement_units: int = Field(ge=0)
    replaced_channels: int = Field(ge=0)
    first_pass: int = Field(ge=0)
    first_pass_unknown: int = Field(ge=0)

    @model_validator(mode="after")
    def valid_counts(self) -> Self:
        needing = self.passed_after_replacement + self.unrecoverable
        if self.finished != self.passed_no_replacement + needing:
            raise ValueError("Finished must equal the three outcome counts")
        if not self.passed_after_replacement <= self.replacement_units <= needing:
            raise ValueError("Replacement-unit count is inconsistent with outcomes")
        if self.replaced_channels < self.replacement_units:
            raise ValueError("Replaced channels must cover replacement units")
        if (self.replaced_channels == 0) != (self.replacement_units == 0):
            raise ValueError("Replacement units and channels must both be zero or nonzero")
        if self.first_pass + self.first_pass_unknown > self.finished - self.replacement_units:
            raise ValueError("First-pass counts must be units without replacements")
        if self.first_pass > self.passed_no_replacement + self.unrecoverable:
            raise ValueError("First-pass count is inconsistent with outcomes")
        return self


class FailureKpiRetestResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    active_run_channels: int = Field(ge=0)
    retested_run_channels: int = Field(ge=0)

    @model_validator(mode="after")
    def retests_are_active(self) -> Self:
        if self.retested_run_channels > self.active_run_channels:
            raise ValueError("Retested run-channels must be active")
        return self


class FailureKpisConnectedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitTestTimePeriodResponse
    filters: UnitTestTimeFilters
    units: FailureKpiUnitsResponse
    retest: FailureKpiRetestResponse
    incomplete: bool


class UnitOutcomesWeeklyWeekResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    start_utc: AwareDatetime
    end_utc: AwareDatetime
    local_start_date: date
    partial: bool
    passed_no_replacement: int = Field(ge=0)
    passed_after_replacement: int = Field(ge=0)
    unrecoverable: int = Field(ge=0)


class UnitOutcomesWeeklyItemResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    unit_id: int = Field(gt=0)
    main_board_serial: str = Field(min_length=1)
    outcome: Literal["passed", "unrecoverable"]
    replaced: bool
    finished_at_utc: AwareDatetime
    week_start_date: date

    @model_validator(mode="after")
    def unrecoverable_is_not_split(self) -> Self:
        if self.outcome == "unrecoverable" and self.replaced:
            raise ValueError("Unrecoverable units cannot be replacement-split")
        return self


class UnitOutcomesWeeklyFilters(ChannelActivityFilters):
    model_config = ConfigDict(extra="forbid")


class UnitOutcomesWeeklyExcludedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    review_required: int = Field(ge=0)
    not_evaluated: int = Field(ge=0)
    failing_recovery_available: int = Field(ge=0)
    failing_needs_analysis: int = Field(ge=0)
    other_saved_result: int = Field(ge=0)
    run_in_progress: int = Field(ge=0)
    outside_period: int = Field(ge=0)


class UnitOutcomesWeeklyConnectedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    filters: UnitOutcomesWeeklyFilters
    weeks: list[UnitOutcomesWeeklyWeekResponse]
    units: list[UnitOutcomesWeeklyItemResponse]
    excluded: UnitOutcomesWeeklyExcludedResponse
    incomplete: bool

    @model_validator(mode="after")
    def consistent_weeks_and_units(self) -> Self:
        if len(self.weeks) != 8 or [week.partial for week in self.weeks] != [False] * 7 + [True]:
            raise ValueError("Exactly eight weeks are required and only the last may be partial")
        for index, week in enumerate(self.weeks):
            if week.start_utc > week.end_utc:
                raise ValueError("Week bounds must be ordered")
            if index and (
                self.weeks[index - 1].end_utc != week.start_utc
                or self.weeks[index - 1].local_start_date + timedelta(days=7)
                != week.local_start_date
            ):
                raise ValueError("Weeks must be contiguous and oldest first")
        if self.weeks[-1].end_utc != self.extracted_at_utc:
            raise ValueError("The partial week must end at extraction")
        seen: set[int] = set()
        expected = {(week.local_start_date, key): 0 for week in self.weeks for key in range(3)}
        previous: UnitOutcomesWeeklyItemResponse | None = None
        by_date = {week.local_start_date: week for week in self.weeks}
        for unit in self.units:
            if unit.unit_id in seen:
                raise ValueError("Unit identifiers must be unique")
            seen.add(unit.unit_id)
            if previous is not None and (
                previous.finished_at_utc < unit.finished_at_utc
                or (
                    previous.finished_at_utc == unit.finished_at_utc
                    and previous.unit_id > unit.unit_id
                )
            ):
                raise ValueError("Units must be ordered by finish date descending then identifier")
            previous = unit
            week = by_date.get(unit.week_start_date)
            if week is None or not week.start_utc <= unit.finished_at_utc < week.end_utc:
                raise ValueError("Each unit must belong to its declared week")
            key = 2 if unit.outcome == "unrecoverable" else 1 if unit.replaced else 0
            expected[(unit.week_start_date, key)] += 1
        for week in self.weeks:
            actual = (
                week.passed_no_replacement,
                week.passed_after_replacement,
                week.unrecoverable,
            )
            wanted = tuple(expected[(week.local_start_date, key)] for key in range(3))
            if actual != wanted:
                raise ValueError("Week counts must match the unit records")
        return self


class RecommendationUsageAnalyses(BaseModel):
    cohort: int = Field(ge=0)
    with_recommendations: int = Field(ge=0)
    on_invalid_runs: int = Field(ge=0)


class RecommendationUsageCountsResponse(BaseModel):
    total: int = Field(ge=0)
    required: int = Field(ge=0)
    optional: int = Field(ge=0)
    other: int = Field(ge=0)


class RecommendationUsageAverageResponse(BaseModel):
    value: FourPlaceDecimalString | None
    n: int = Field(ge=0)


class RecommendationUsageConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitStatusPeriodResponse
    filters: UnitStatusFilters
    analyses: RecommendationUsageAnalyses
    recommendations: RecommendationUsageCountsResponse
    linked: RecommendationUsageCountsResponse
    linked_share: FourPlaceDecimalString | None
    avg_improvement_linked_db: RecommendationUsageAverageResponse
    avg_improvement_all_db: RecommendationUsageAverageResponse
    unlinked_events: int = Field(ge=0)
    unlinked_unattributed: int = Field(ge=0)
    linked_events_in_period: int = Field(ge=0)


class StationSecondsPerChannelResponse(BaseModel):
    median: FourPlaceDecimalString | None
    n: int = Field(ge=0)


class StationCountsResponse(FailureRateCountsResponse):
    runs: int = Field(ge=0)
    units: int = Field(ge=0)
    active_run_channels: int = Field(ge=0)
    retested_run_channels: int = Field(ge=0)
    retest_share: float | None = Field(default=None, ge=0, le=1)
    seconds_per_channel: StationSecondsPerChannelResponse


class StationRowResponse(StationCountsResponse):
    station_number: int | None = Field(default=None, gt=0)


class StationSummaryConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitStatusPeriodResponse
    filters: ChannelActivityFilters
    classification_rule: Literal["strict >, run limit snapshot"] = "strict >, run limit snapshot"
    stations: list[StationRowResponse]
    totals: StationCountsResponse
    incomplete: bool


class ChannelFailureResponse(FailureRateCountsResponse):
    logical_channel: int = Field(gt=0)


class ChannelFailuresConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitStatusPeriodResponse
    filters: ChannelActivityFilters
    classification_rule: Literal["strict >, run limit snapshot"] = "strict >, run limit snapshot"
    totals: FailureRateCountsResponse
    runs: int = Field(ge=0)
    max_channel: int | None = Field(default=None, gt=0)
    channels: list[ChannelFailureResponse]
    incomplete: bool


class FailureConcentrationChannelResponse(FailureRateCountsResponse):
    model_config = ConfigDict(extra="forbid")

    logical_channel: int = Field(gt=0)


class FailureConcentrationPortResponse(FailureRateCountsResponse):
    model_config = ConfigDict(extra="forbid")

    physical_port: int = Field(gt=0)
    extra: bool


class FailureConcentrationConnectedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitStatusPeriodResponse
    filters: UnitStatusFilters
    classification_rule: Literal["strict >, run limit snapshot"] = "strict >, run limit snapshot"
    totals: FailureRateCountsResponse
    runs: int = Field(ge=0)
    channels: list[FailureConcentrationChannelResponse]
    ports: list[FailureConcentrationPortResponse]
    incomplete: bool


class FailureWavelengthPairResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    wavelength_mode: Literal["SM", "MM"]
    wavelength_1_nm: int = Field(gt=0)
    wavelength_2_nm: int = Field(gt=0)
    failed: int = Field(ge=1)
    first_only: int = Field(ge=0)
    second_only: int = Field(ge=0)
    both: int = Field(ge=0)

    @model_validator(mode="after")
    def valid_pair_counts(self) -> Self:
        if self.wavelength_1_nm == self.wavelength_2_nm:
            raise ValueError("Wavelengths must be distinct")
        if self.failed != self.first_only + self.second_only + self.both:
            raise ValueError("Failure buckets must sum to failed")
        return self


class FailureWavelengthTotalsResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    failed: int = Field(ge=0)
    observed: int = Field(ge=0)
    unknown_criteria: int = Field(ge=0)
    runs: int = Field(ge=0)

    @model_validator(mode="after")
    def observed_covers_failures(self) -> Self:
        if self.observed < self.failed:
            raise ValueError("Observed must cover failures")
        return self


class FailureWavelengthsConnectedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitStatusPeriodResponse
    filters: ChannelActivityFilters
    pairs: list[FailureWavelengthPairResponse]
    totals: FailureWavelengthTotalsResponse
    incomplete: bool

    @model_validator(mode="after")
    def pairs_match_totals(self) -> Self:
        if sum(pair.failed for pair in self.pairs) != self.totals.failed:
            raise ValueError("Pair failures must sum to total failures")
        return self


class FilterOptionsQueryParams(BaseModel):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    purpose: list[RunPurpose] = Field(default_factory=lambda: [RunPurpose.PRODUCTION])


class FilterOptionsFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    purpose: list[RunPurpose]


class FilterOptionsConnectedResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    extracted_at_utc: AwareDatetime
    timezone: Literal["America/Los_Angeles"] = "America/Los_Angeles"
    period: UnitStatusPeriodResponse
    filters: FilterOptionsFilters
    switch_models: list[str]
    wavelength_modes: list[Literal["MM", "SM"]]
    channel_counts: list[int]
    stations: list[int]
    operators: list[str]
    operators_truncated: bool
    incomplete: bool


class ReportingFailureResponse(BaseModel):
    code: str


class UnitSearchQueryParams(PeriodDateQueryParams):
    model_config = ConfigDict(extra="forbid", hide_input_in_errors=True)

    q: str | None = None
    period: PeriodKey | None = None

    @model_validator(mode="after")
    def dates_match_optional_period(self) -> Self:
        has_dates = self.start_date is not None and self.end_date is not None
        if (self.period == "custom") != has_dates:
            raise ValueError("Dates must be set if and only if period is custom")
        return self

    purpose: list[RunPurpose] | None = None
    switch_model: str | None = None
    wavelength_mode: Literal["SM", "MM"] | None = None
    channel_count: int | None = None
    station: int | None = None
    operator: OperatorFilter | None = None


class UnitSearchFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    purpose: list[RunPurpose] | None
    switch_model: str | None
    wavelength_mode: Literal["SM", "MM"] | None
    channel_count: int | None
    station: int | None
    operator: str | None


class UnitSearchItem(BaseModel):
    unit_id: int = Field(gt=0)
    main_board_serial: str
    part_number: str | None
    unit_model: str | None
    current_switch_serial: str | None
    current_switch_model: str | None
    last_run_started_at_utc: AwareDatetime | None
    run_count: int = Field(ge=0)


class UnitSearchConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    period: UnitStatusPeriodResponse | None
    filters: UnitSearchFilters
    items: list[UnitSearchItem]
    has_more: bool


class UnitDetail(BaseModel):
    unit_id: int = Field(gt=0)
    main_board_serial: str
    part_number: str | None
    unit_model: str | None
    front_panel_channel_count: int | None = Field(default=None, gt=0)
    created_at_utc: AwareDatetime
    updated_at_utc: AwareDatetime


class SwitchCliFirmware(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version: str
    build_date: str | None
    built_by: str | None
    build_hash: str | None
    firmware_type: str | None
    queried_at_utc: AwareDatetime
    source_command: Literal["fw"]
    raw_text: str

    @field_validator("version", "raw_text")
    @classmethod
    def required_text_is_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Firmware text is required")
        return value


class UnitAssignment(BaseModel):
    assignment_id: int = Field(gt=0)
    switch_serial: str
    switch_model: str
    firmware_version: str | None
    cli_firmware_status: Literal["available", "not_recorded", "invalid"]
    cli_firmware: SwitchCliFirmware | None
    installed_at_utc: AwareDatetime
    installed_by: str
    removed_at_utc: AwareDatetime | None
    removed_by: str | None
    removal_reason: str | None

    @model_validator(mode="after")
    def cli_firmware_matches_status(self) -> Self:
        if (self.cli_firmware_status == "available") != (self.cli_firmware is not None):
            raise ValueError("CLI firmware status and value are inconsistent")
        return self


class RunVoidInfo(BaseModel):
    voided_at_utc: AwareDatetime
    voided_by: str
    reason: str


class RunLimits(BaseModel):
    model: str
    wavelength_mode: Literal["SM", "MM"]
    too_good_below_db: JsonDecimal
    warning_enabled: bool
    warning_above_db: JsonDecimal | None
    fail_above_db: JsonDecimal


class RunTiming(BaseModel):
    quality: Literal["confirmed", "checkpoint_estimate", "partial", "provisional", "unavailable"]
    active_seconds: float | None = Field(default=None, ge=0)
    elapsed_seconds: float = Field(ge=0)
    stopped_seconds: float | None = Field(default=None, ge=0)
    session_count: int = Field(ge=0)


class RunMeasurementCounts(BaseModel):
    logical_channels_measured: int = Field(ge=0)
    failing_channels: int | None = Field(default=None, ge=0)
    warning_channels: int | None = Field(default=None, ge=0)
    extra_candidates_measured: int = Field(ge=0)


class UnitRun(BaseModel):
    run_id: int = Field(gt=0)
    assignment_id: int = Field(gt=0)
    run_number: int = Field(gt=0)
    run_started_at_utc: AwareDatetime
    run_ended_at_utc: AwareDatetime | None
    tested_by: str
    station_number: int | None = Field(default=None, gt=0)
    wavelength_mode: Literal["SM", "MM"]
    operating_band: str
    front_panel_channel_count: int | None = Field(default=None, gt=0)
    part_number_snapshot: str | None
    application_version: str
    completion_status: Literal["in_progress", "complete", "stopped", "failed"]
    run_purpose: RunPurpose
    analysis_status: Literal["pending", "included", "excluded", "superseded"]
    superseded_by_run_id: int | None = Field(default=None, gt=0)
    void_info: RunVoidInfo | None
    limits: RunLimits | None
    timing: RunTiming
    counts: RunMeasurementCounts


class UnitDetailConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    unit: UnitDetail
    assignments: list[UnitAssignment]
    assignments_incomplete: bool
    runs: list[UnitRun]
    has_more: bool


class ChannelAttempt(BaseModel):
    measurement_id: int = Field(gt=0)
    logical_channel: int | None = Field(default=None, gt=0)
    physical_port: int = Field(gt=0)
    attempt_number: int = Field(gt=0)
    wavelength_1_nm: int = Field(gt=0)
    wavelength_1_il_db: JsonDecimal
    wavelength_2_nm: int = Field(gt=0)
    wavelength_2_il_db: JsonDecimal
    written_at_utc: AwareDatetime
    written_by: str
    is_current: bool
    classification: Literal["pass", "warning", "fail", "too_good", "unknown"] | None
    classification_rule: str | None


class RunChannelsConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    run_id: int = Field(gt=0)
    logical_channels: list[ChannelAttempt]
    extra_candidates: list[ChannelAttempt]
    incomplete: bool


class ChannelMapItem(BaseModel):
    logical_channel: int = Field(gt=0)
    initial_physical_port: int = Field(gt=0)
    effective_physical_port: int = Field(gt=0)
    is_replaced: bool
    latest_replaced_at_utc: AwareDatetime | None


class ReplacementItem(BaseModel):
    replacement_id: int = Field(gt=0)
    logical_channel: int = Field(gt=0)
    previous_physical_port: int = Field(gt=0)
    replacement_physical_port: int = Field(gt=0)
    reason: str
    replaced_by: str
    replaced_at_utc: AwareDatetime
    related_run_id: int | None = Field(default=None, gt=0)
    source_recommendation_id: int | None = Field(default=None, gt=0)
    notes: str | None


class ConfirmedExtraPortItem(BaseModel):
    physical_port: int = Field(gt=0)
    wavelength_1_nm: int = Field(gt=0)
    wavelength_1_il_db: JsonDecimal
    wavelength_2_nm: int = Field(gt=0)
    wavelength_2_il_db: JsonDecimal
    attempt_number: int = Field(gt=0)
    run_id: int = Field(gt=0)
    written_at_utc: AwareDatetime
    analysis_status: Literal["pending", "included", "excluded", "superseded"]


class SpareItem(BaseModel):
    spare_event_id: int = Field(gt=0)
    physical_port: int = Field(gt=0)
    action: Literal["designated", "undesignated"]
    recorded_by: str
    recorded_at_utc: AwareDatetime


class AnalysisRecommendationItem(BaseModel):
    recommendation_id: int = Field(gt=0)
    recommendation_rank: int = Field(gt=0)
    category: Literal["required", "optional"]
    logical_channel: int = Field(gt=0)
    current_physical_port: int = Field(gt=0)
    candidate_physical_port: int = Field(gt=0)
    current_wavelength_1_il_db: JsonDecimal
    current_wavelength_2_il_db: JsonDecimal
    candidate_wavelength_1_il_db: JsonDecimal
    candidate_wavelength_2_il_db: JsonDecimal
    current_worst_loss_db: JsonDecimal
    candidate_worst_loss_db: JsonDecimal
    improvement_db: JsonDecimal
    used: bool


class ReplacementAnalysisItem(BaseModel):
    analysis_id: int = Field(gt=0)
    run_id: int = Field(gt=0)
    analyzed_at_utc: AwareDatetime
    analyzed_by: str
    result_status: str
    recommendations: list[AnalysisRecommendationItem]


class AssignmentHardwareConnectedResponse(BaseModel):
    data_source: Literal["test_database"] = "test_database"
    tls: Literal["verified", "encrypted_unverified"]
    assignment_id: int = Field(gt=0)
    channel_map: list[ChannelMapItem]
    replacements: list[ReplacementItem]
    extra_ports: list[ConfirmedExtraPortItem]
    spares: list[SpareItem]
    analyses: list[ReplacementAnalysisItem]
    incomplete: bool


class ErrorDetail(BaseModel):
    field: str
    code: str


class ErrorBody(BaseModel):
    code: str
    message: str
    details: list[ErrorDetail] = Field(default_factory=list)


class ErrorResponse(BaseModel):
    error: ErrorBody
