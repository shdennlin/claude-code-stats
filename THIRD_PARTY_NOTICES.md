# Third-party notices

`report.html` (and the `cc-stats` binary that writes it) includes the components below. Versions and
checksums are in `ui/vendor/VERSION`.

| Component | Version | Licence | Text |
|---|---|---|---|
| Apache ECharts | 6.1.0 | Apache-2.0 | `ui/vendor/LICENSE-echarts`, `ui/vendor/NOTICE-echarts` |
| d3 (parts, inside ECharts) | — | BSD-3-Clause | `ui/vendor/LICENSE-d3` |
| zrender (inside ECharts) | 6.1.0 | BSD-3-Clause | `ui/vendor/LICENSE-zrender` |
| htm | 3.1.1 | Apache-2.0 | `ui/vendor/LICENSE-htm` |
| Preact (inside htm's standalone build) | — | MIT | `ui/vendor/LICENSE-preact` |

The two npm packages the files come from do not include the licence texts of zrender and Preact.
`LICENSE-zrender` and `LICENSE-preact` were copied from the default branch of `ecomfe/zrender` and
`preactjs/preact`.
