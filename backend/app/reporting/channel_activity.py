from collections.abc import Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from types import MappingProxyType
from zoneinfo import ZoneInfo

PACIFIC_TIMEZONE_NAME = "America/Los_Angeles"
PACIFIC_TIMEZONE = ZoneInfo(PACIFIC_TIMEZONE_NAME)
PERIOD_KEYS = ("today", "yesterday", "this_week", "last_30_days")
PeriodKey = str


@dataclass(frozen=True)
class ActivityWindow:
    start_utc: datetime
    end_utc: datetime
    partial: bool
    local_date: date | None = None


@dataclass(frozen=True)
class ChannelActivityBoundaries:
    extracted_at_utc: datetime
    periods: Mapping[str, ActivityWindow]
    daily: tuple[ActivityWindow, ...]
    filter_options: ActivityWindow


@dataclass(frozen=True)
class WeeklyOutcomeBoundaries:
    extracted_at_utc: datetime
    weeks: tuple[ActivityWindow, ...]


def _local_midnight_utc(value: date) -> datetime:
    return datetime.combine(value, time.min, tzinfo=PACIFIC_TIMEZONE).astimezone(UTC)


def resolve_activity_window(
    extracted_at: datetime,
    period: PeriodKey,
    start_date: date | None = None,
    end_date: date | None = None,
) -> ActivityWindow:
    """Resolve one fixed or custom Pacific calendar window from extraction time T."""
    if extracted_at.tzinfo is None or extracted_at.utcoffset() is None:
        raise ValueError("An aware extraction time is required")
    extracted_at_utc = extracted_at.astimezone(UTC).replace(
        microsecond=(extracted_at.astimezone(UTC).microsecond // 1000) * 1000
    )
    today = extracted_at_utc.astimezone(PACIFIC_TIMEZONE).date()
    today_start = _local_midnight_utc(today)
    if period == "custom":
        if start_date is None or end_date is None:
            raise ValueError("Both dates are required for a custom period")
        if start_date > end_date:
            raise ValueError("The start date must not follow the end date")
        if end_date > today:
            raise ValueError("The end date must not be after today")
        if (end_date - start_date).days + 1 > 366:
            raise ValueError("A custom period may contain at most 366 dates")
        return ActivityWindow(
            _local_midnight_utc(start_date),
            extracted_at_utc if end_date == today else _local_midnight_utc(end_date + timedelta(1)),
            end_date == today,
        )
    if start_date is not None or end_date is not None:
        raise ValueError("Dates are accepted only for a custom period")
    if period == "today":
        return ActivityWindow(today_start, extracted_at_utc, True)
    if period == "yesterday":
        start = _local_midnight_utc(today - timedelta(1))
        return ActivityWindow(start, today_start, False)
    if period == "this_week":
        start = _local_midnight_utc(today - timedelta(days=today.weekday()))
        return ActivityWindow(start, extracted_at_utc, True)
    if period == "last_30_days":
        return ActivityWindow(
            _local_midnight_utc(today - timedelta(days=29)), extracted_at_utc, True
        )
    raise ValueError("Unknown period")


def compute_channel_activity_boundaries(
    extracted_at: datetime,
    start_date: date | None = None,
    end_date: date | None = None,
) -> ChannelActivityBoundaries:
    """Return Pacific calendar windows as UTC instants for one extraction time."""
    if extracted_at.tzinfo is None or extracted_at.utcoffset() is None:
        raise ValueError("An aware extraction time is required")
    extracted_at_utc = extracted_at.astimezone(UTC)
    # SQL timestamps are DATETIME2(3); keep response and bound-query T identical.
    extracted_at_utc = extracted_at_utc.replace(
        microsecond=(extracted_at_utc.microsecond // 1000) * 1000
    )
    local_now = extracted_at_utc.astimezone(PACIFIC_TIMEZONE)
    today = local_now.date()
    if (start_date is None) != (end_date is None):
        raise ValueError("Both custom dates must be supplied together")
    period_values = {key: resolve_activity_window(extracted_at_utc, key) for key in PERIOD_KEYS}
    if start_date is not None and end_date is not None:
        period_values["custom"] = resolve_activity_window(
            extracted_at_utc, "custom", start_date, end_date
        )
    periods = MappingProxyType(period_values)
    daily = tuple(
        ActivityWindow(
            start_utc=_local_midnight_utc(day),
            end_utc=(
                extracted_at_utc if day == today else _local_midnight_utc(day + timedelta(days=1))
            ),
            partial=day == today,
            local_date=day,
        )
        for day in (today - timedelta(days=offset) for offset in range(30, -1, -1))
    )
    return ChannelActivityBoundaries(
        extracted_at_utc=extracted_at_utc,
        periods=periods,
        daily=daily,
        filter_options=ActivityWindow(daily[0].start_utc, daily[-1].start_utc, False),
    )


def compute_weekly_outcome_boundaries(extracted_at: datetime) -> WeeklyOutcomeBoundaries:
    """Return the current and seven prior Pacific Monday-start weeks, oldest first."""
    if extracted_at.tzinfo is None or extracted_at.utcoffset() is None:
        raise ValueError("An aware extraction time is required")
    extracted_at_utc = extracted_at.astimezone(UTC).replace(
        microsecond=(extracted_at.microsecond // 1000) * 1000
    )
    local_today = extracted_at_utc.astimezone(PACIFIC_TIMEZONE).date()
    current_monday = local_today - timedelta(days=local_today.weekday())
    oldest_monday = current_monday - timedelta(weeks=7)
    weeks = tuple(
        ActivityWindow(
            start_utc=_local_midnight_utc(start_date),
            end_utc=(
                extracted_at_utc
                if index == 7
                else _local_midnight_utc(start_date + timedelta(days=7))
            ),
            partial=index == 7,
            local_date=start_date,
        )
        for index in range(8)
        for start_date in (oldest_monday + timedelta(weeks=index),)
    )
    return WeeklyOutcomeBoundaries(extracted_at_utc=extracted_at_utc, weeks=weeks)
