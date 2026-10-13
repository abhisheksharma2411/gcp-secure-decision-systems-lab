# One command runs everything. No cloud project, no credentials, no network.
#
#   make verify

NODE ?= node
NPX  ?= npx
PY   ?= python3

TESTS = tests/features.test.ts tests/labels.test.ts tests/decision.test.ts \
        tests/evaluation.test.ts tests/replay.test.ts tests/investigation.test.ts \
        tests/scenarios.test.ts

.PHONY: help verify test typecheck report determinism replay secret-scan clean

help:
	@echo "verify        run everything (no cloud project, no credentials, no network)"
	@echo "test          features, labels, decisions, evaluation, replay, investigation, matrix"
	@echo "typecheck     strict TypeScript check (needs: npm install)"
	@echo "report        run every experiment -> results/"
	@echo "determinism   re-run the report and require byte-identical output"
	@echo "replay        print one decision envelope and replay it"
	@echo "secret-scan   credential scan"
	@echo "clean         remove generated results"

verify: typecheck test report determinism secret-scan
	@echo ""
	@echo "verify: PASS"

test:
	@echo "== features, labels, decisions, evaluation, replay, investigation, matrix =="
	$(NODE) --test $(TESTS)

typecheck:
	@echo "== strict type check =="
	@if [ -d node_modules/typescript ]; then \
		$(NPX) tsc --noEmit -p tsconfig.json && echo "typecheck: PASS"; \
	else \
		echo "typecheck: SKIPPED (run 'npm install' to enable)"; \
	fi

report:
	@echo "== experiments =="
	@$(NODE) scripts/report.ts > /dev/null
	@echo "wrote results/platform.json and results/report.md"

determinism:
	@echo "== determinism: the report must not move =="
	@cp results/platform.json results/.determinism.tmp
	@$(NODE) scripts/report.ts > /dev/null
	@cmp -s results/platform.json results/.determinism.tmp \
		&& echo "determinism: PASS" \
		|| (echo "determinism: FAIL - results changed between identical runs"; \
		    rm -f results/.determinism.tmp; exit 1)
	@rm -f results/.determinism.tmp

replay:
	@$(NODE) scripts/replay-one.ts

secret-scan:
	@echo "== secret scan =="
	@$(PY) scripts/secret-scan.py

clean:
	rm -rf results/*.json results/*.md
