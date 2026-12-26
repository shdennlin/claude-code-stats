//! The scan time zone: a fixed offset, or this machine's zone with its daylight saving rules.

use chrono::{
    DateTime, FixedOffset, Local, LocalResult, NaiveDate, NaiveDateTime, Offset, TimeZone,
};
use std::cell::RefCell;
use std::collections::HashMap;

#[derive(Clone, Copy, Debug)]
pub(crate) enum Zone {
    Fixed(FixedOffset),
    Local,
}

/// The offset in force at an instant (unix seconds).
pub(crate) trait Offsets {
    fn offset_at(&self, unix: i64) -> FixedOffset;

    /// Seconds since the epoch on the wall clock.
    fn wall(&self, unix: i64) -> i64 {
        unix + i64::from(self.offset_at(unix).local_minus_utc())
    }

    /// The calendar date on the wall clock.
    fn date_at(&self, unix: i64) -> Option<NaiveDate> {
        Some(DateTime::from_timestamp(self.wall(unix), 0)?.date_naive())
    }
}

impl Offsets for FixedOffset {
    fn offset_at(&self, _: i64) -> FixedOffset {
        *self
    }
}

impl Offsets for Zone {
    fn offset_at(&self, unix: i64) -> FixedOffset {
        match self {
            Zone::Fixed(offset) => *offset,
            Zone::Local => {
                thread_local! {
                    static BY_HOUR: RefCell<HashMap<i64, FixedOffset>> = RefCell::default();
                }
                // zones change offset on the hour, and the system lookup is slow per event
                let hour = unix.div_euclid(3600);
                BY_HOUR.with_borrow_mut(|seen| {
                    *seen.entry(hour).or_insert_with(|| {
                        DateTime::from_timestamp(hour * 3600, 0).map_or_else(
                            || Local.offset_from_utc_datetime(&NaiveDateTime::default()),
                            |at| Local.offset_from_utc_datetime(&at.naive_utc()),
                        )
                    })
                })
            }
        }
    }
}

impl TimeZone for Zone {
    type Offset = FixedOffset;

    fn from_offset(offset: &FixedOffset) -> Zone {
        Zone::Fixed(offset.fix())
    }

    fn offset_from_local_date(&self, local: &NaiveDate) -> LocalResult<FixedOffset> {
        self.offset_from_local_datetime(&local.and_hms_opt(0, 0, 0).unwrap_or_default())
    }

    fn offset_from_local_datetime(&self, local: &NaiveDateTime) -> LocalResult<FixedOffset> {
        match self {
            Zone::Fixed(offset) => LocalResult::Single(*offset),
            Zone::Local => Local.offset_from_local_datetime(local),
        }
    }

    fn offset_from_utc_date(&self, utc: &NaiveDate) -> FixedOffset {
        self.offset_from_utc_datetime(&utc.and_hms_opt(0, 0, 0).unwrap_or_default())
    }

    fn offset_from_utc_datetime(&self, utc: &NaiveDateTime) -> FixedOffset {
        self.offset_at(utc.and_utc().timestamp())
    }
}

/// (from, offset in seconds) at `from` and at every change up to `to`, to the hour.
pub(crate) fn changes(zone: &Zone, from: i64, to: i64) -> Vec<(i64, i32)> {
    let mut out: Vec<(i64, i32)> = Vec::new();
    let mut at = from.div_euclid(3600) * 3600;
    while at <= to {
        let offset = zone.offset_at(at).local_minus_utc();
        if out.last().is_none_or(|last| last.1 != offset) {
            out.push((at, offset));
        }
        at += 3600;
    }
    out
}
