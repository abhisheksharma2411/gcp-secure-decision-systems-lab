# One command runs everything. No cloud project, no credentials, no network.
#
#   make verify

NODE ?= node
NPX  ?= npx
PY   ?= python3

TESTS = tests/budget.test.ts tests/policy.test.ts tests/featurestore.test.ts \
        tests/envelope.test.ts tests/scenarios.test.ts tests/workload.test.ts

.PHONY: help verify test typecheck report determinism trace secret-scan clean

help:
	@echo "verify        run everything (no cloud project, no credentials, no network)"
	@echo "test          budget, policy, feature store, envelope, scenarios, workload"
	@echo "typecheck     strict TypeScript check (needs: npm install)"
	@echo "report        run every experiment -> results/"
	@echo "determinism   re-run the report and require byte-identical output"
	@echo "trace         print one decision envelope (see: node scripts/trace.ts --help)"
	@echo "secret-scan   credential scan"
	@echo "clean         remove generated results"

verify: typecheck test report determinism secret-scan
	@echo ""
	@echo "verify: PASS"

test:
	@echo "== budget, policy, store, envelope, scenarios, workload =="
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
	@echo "wrote results/decisions.json and results/report.md"

determinism:
	@echo "== determinism: the report must not move =="
	@cp results/decisions.json results/.determinism.tmp
	@$(NODE) scripts/report.ts > /dev/null
	@cmp -s results/decisions.json results/.determinism.tmp \
		&& echo "determinism: PASS" \
		|| (echo "determinism: FAIL - results changed between identical runs"; \
		    rm -f results/.determinism.tmp; exit 1)
	@rm -f results/.determinism.tmp

trace:
	@$(NODE) scripts/trace.ts --case C09

secret-scan:
	@echo "== secret scan =="
	@$(PY) scripts/secret-scan.py

clean:
	rm -rf results/*.json results/*.md
