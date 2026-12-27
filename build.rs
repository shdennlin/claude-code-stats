//! Splice the files listed in ui/manifest.txt into ui/index.html, giving the single-file report
//! template. No Node toolchain: the report is plain CSS and JavaScript.

use std::{env, fs, path::Path};

fn main() {
    println!("cargo:rerun-if-changed=ui");
    let ui = Path::new("ui");
    let read =
        |name: &str| fs::read_to_string(ui.join(name)).unwrap_or_else(|e| panic!("ui/{name}: {e}"));
    let mut styles = String::new();
    let mut scripts = String::new();
    for name in read("manifest.txt").lines().map(str::trim) {
        if name.is_empty() || name.starts_with('#') {
            continue;
        }
        let text = read(name);
        if name.ends_with(".css") {
            styles.push_str(&text);
        } else {
            // either sequence would end, or comment out, the inline <script> element
            for banned in ["</script", "<!--"] {
                assert!(
                    !text.contains(banned),
                    "ui/{name} must not contain {banned}"
                );
            }
            scripts.push_str(&text);
            // minified files may end without a semicolon
            scripts.push_str("\n;\n");
        }
    }
    // Scripts last: the vendored and data-bearing text must not be searched for the other marker.
    let html = read("index.html")
        .replacen("/*__CC_STYLES__*/", &styles, 1)
        .replacen("/*__CC_SCRIPTS__*/", &scripts, 1);
    let out = Path::new(&env::var("OUT_DIR").expect("OUT_DIR")).join("report.html");
    fs::write(out, html).expect("write report.html");
}
