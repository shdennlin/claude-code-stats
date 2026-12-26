BIN  := cc-stats
TARGET := target/release/$(BIN)
# Extra CLI args, e.g. `make run ARGS="--days 90"` (--open is always passed)
ARGS ?=
# Per-machine overrides (gitignored), e.g. `SOURCE := /path/to/projects-backup`.
-include Makefile.local

# Transcript dir for `make run`. Empty = cc-stats default (~/.claude/projects).
# Override with `make run SOURCE=/path` or in Makefile.local. Ignored if missing.
SOURCE ?=

.DEFAULT_GOAL := help
.PHONY: help build run test clean

help: ## Show this help
	@grep -E '^[a-z]+:.*##' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-8s %s\n", $$1, $$2}'
	@echo '  (pass flags with ARGS="...", e.g. make run ARGS="--days 90")'

build: ## Build the release binary
	cargo build --release

run: build ## Build, run, and open the report
	./$(TARGET) --open $(if $(and $(SOURCE),$(wildcard $(SOURCE)/.)),--source $(SOURCE),) $(ARGS)

test: ## Run unit and report regression tests
	cargo test
	cargo build
	python3 tests/usage_regression.py
	python3 tests/runs_regression.py
	python3 tests/outcomes_regression.py
	python3 tests/quota_regression.py
	python3 tests/anonymize_regression.py
	python3 tests/scan_regression.py
	node tests/payload.cjs
	node tests/select_time.cjs
	node tests/select_breakdown.cjs
	node tests/select_rhythm.cjs
	node tests/select_export.cjs
	node tests/select_burn.cjs
	python3 tests/fields_regression.py
	python3 tests/reconcile_regression.py
	python3 tests/schedule_regression.py
	python3 tests/tz_regression.py
	node tests/report_dates.cjs
	node tests/runs_view.cjs
	node tests/burn_view.cjs

clean: ## Remove build artifacts
	cargo clean
