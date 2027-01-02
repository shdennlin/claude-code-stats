BIN  := cc-stats
TARGET := target/release/$(BIN)
# Extra CLI args, e.g. `make run ARGS="--days 90"` (--open is always passed)
ARGS ?=
# Per-machine overrides (gitignored), e.g. `SOURCE := /path/to/projects-backup`.
-include Makefile.local

# Transcript dir for `make run`. Empty = cc-stats default (~/.claude/projects).
# Override with `make run SOURCE=/path` or in Makefile.local. Ignored if missing.
SOURCE ?=

# Report that `make open` shows: where `make run` writes it by default.
REPORT ?= out/report.html

.DEFAULT_GOAL := help
.PHONY: help build run open test clean

help: ## Show this help
	@grep -hE '^[a-z]+:.*##' $(MAKEFILE_LIST) | awk -F ':.*## ' '{printf "  make %-8s %s\n", $$1, $$2}'
	@echo '  (pass flags with ARGS="...", e.g. make run ARGS="--days 90")'

build: ## Build the release binary
	cargo build --release

run: build ## Build, run, and open the report
	./$(TARGET) --open $(if $(and $(SOURCE),$(wildcard $(SOURCE)/.)),--source $(SOURCE),) $(ARGS)

open: ## Open the last report without regenerating it
	@if [ ! -f "$(REPORT)" ]; then echo "No report at $(REPORT) yet. Run 'make run' first." >&2; exit 1; fi
	@echo "$(REPORT) was generated $$(date -r "$(REPORT)" '+%Y-%m-%d %H:%M'). Run 'make run' to refresh it."
	@if command -v open >/dev/null 2>&1; then open "$(REPORT)"; else xdg-open "$(REPORT)"; fi

test: ## Run unit and report regression tests
	cargo test
	cargo build
	python3 tests/usage_regression.py
	python3 tests/runs_regression.py
	python3 tests/outcomes_regression.py
	python3 tests/quota_regression.py
	python3 tests/anonymize_regression.py
	python3 tests/scan_regression.py
	python3 tests/move_regression.py
	node tests/payload.cjs
	node tests/select_time.cjs
	node tests/select_breakdown.cjs
	node tests/select_rhythm.cjs
	node tests/select_export.cjs
	node tests/select_burn.cjs
	node tests/select_runs.cjs
	node tests/select_move.cjs
	node tests/state.cjs
	python3 tests/fields_regression.py
	python3 tests/reconcile_regression.py
	python3 tests/schedule_regression.py
	python3 tests/tz_regression.py

clean: ## Remove build artifacts
	cargo clean
