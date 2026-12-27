//! The data embedded in report.html: the report without the per-session rows the viewer does not
//! read, repeated strings swapped for indexes into a table, gzipped, then base64. Base64 also means
//! no transcript string can ever end, or comment out, the <script> element around it.

use super::Report;
use anyhow::Result;
use base64::{engine::general_purpose::STANDARD, Engine};
use flate2::{write::GzEncoder, Compression};
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::io::Write;

/// Fields that repeat a few values thousands of times. ui/js/core/payload.js holds the same list.
const INTERNED: &[(&str, &[&str])] = &[
    ("session_days", &["project", "session_id", "title", "file"]),
    ("runs", &["project", "trigger"]),
    ("activity", &["project", "date"]),
    ("agent_activity", &["project", "date", "kind"]),
    ("landed_daily", &["project", "date"]),
];

pub(crate) fn encode(report: &Report) -> Result<String> {
    let mut value = serde_json::to_value(report)?;
    if let Some(object) = value.as_object_mut() {
        object.remove("sessions");
        intern(object);
    }
    compress(&value)
}

fn intern(report: &mut Map<String, Value>) {
    let mut table: Vec<Value> = Vec::new();
    let mut index: HashMap<String, usize> = HashMap::new();
    for (list, fields) in INTERNED {
        let Some(rows) = report.get_mut(*list).and_then(Value::as_array_mut) else {
            continue;
        };
        for row in rows.iter_mut().filter_map(Value::as_object_mut) {
            for field in *fields {
                let Some(slot) = row.get_mut(*field) else {
                    continue;
                };
                let Value::String(text) = slot else { continue };
                let n = *index.entry(text.clone()).or_insert_with(|| {
                    table.push(Value::String(text.clone()));
                    table.len() - 1
                });
                *slot = Value::from(n);
            }
        }
    }
    report.insert("strings".into(), Value::Array(table));
}

fn compress(value: &Value) -> Result<String> {
    let mut gzip = GzEncoder::new(Vec::new(), Compression::default());
    gzip.write_all(&serde_json::to_vec(value)?)?;
    Ok(STANDARD.encode(gzip.finish()?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::read::GzDecoder;
    use serde_json::json;
    use std::io::Read;

    #[test]
    fn hostile_strings_cannot_reach_the_html_and_survive_the_round_trip() {
        let v =
            json!({"name": "</script><!--<img src=x onerror=alert(1)>\u{2028}\u{2029}中文\"'&"});
        let text = compress(&v).unwrap();
        assert!(text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"+/=".contains(&b)));
        let mut json = String::new();
        GzDecoder::new(STANDARD.decode(text).unwrap().as_slice())
            .read_to_string(&mut json)
            .unwrap();
        assert_eq!(serde_json::from_str::<Value>(&json).unwrap(), v);
    }

    #[test]
    fn repeated_strings_are_interned_and_nulls_stay_null() {
        let mut report = json!({"session_days": [{"project": "p", "title": null},
            {"project": "p", "title": "t"}], "runs": [{"project": "p", "trigger": "x"}]});
        intern(report.as_object_mut().unwrap());
        assert_eq!(report["strings"], json!(["p", "t", "x"]));
        assert_eq!(
            report["session_days"][0],
            json!({"project": 0, "title": null})
        );
        assert_eq!(report["runs"][0], json!({"project": 0, "trigger": 2}));
    }
}
