# One command runs everything. No cloud project, no credentials, no network.
#
#   make verify
#
# Synthetic data only. No real account, person, bank or payment appears here.

NODE ?= node
NPX  ?= npx
PY   ?= python3

TESTS = tests/world.test.ts tests/harness.test.ts tests/signals.test.ts \
        tests/detection.test.ts tests/controls.test.ts tests/mutation.test.ts \
        tests/oracle.test.ts

.PHONY: help verify test typecheck report determinism query-files secret-scan clean

help:
	@echo "verify        run everything (no cloud project, no credentials, no network)"
	@echo "test          world, harness guards, queries, detection, controls, mutations, oracle"
	@echo "typecheck     strict TypeScript check (needs: npm install)"
	@echo "report        run every experiment -> results/"
	@echo "determinism   run the report twice and require byte-identical output"
	@echo "query-files   every .gql/.sql file is marked NOT EXECUTED"
	@echo "secret-scan   credential and account-number scan"
	@echo "clean         remove the two generated result files"

verify: typecheck test report determinism query-files secret-scan
	@echo ""
	@echo "verify: PASS"

test:
	@echo "== world, harness, queries, detection, controls, mutations, oracle =="
	$(NODE) --test $(TESTS)

typecheck:
	@echo "== strict type check =="
	@if [ -d node_modules/typescript ]; then \
		$(NPX) tsc --noEmit -p tsconfig.json && echo "typecheck: PASS"; \
	else \
		echo "typecheck: SKIPPED (run 'npm install' to enable)"; \
	fi

report:
	@echo "== detection, freshness, controls, mutations, review cases, oracle =="
	@$(NODE) scripts/report.ts

determinism:
	@echo "== determinism: report twice, compare bytes =="
	@cp results/results.json results/.determinism-a.json
	@cp results/report.md results/.determinism-a.md
	@$(NODE) scripts/report.ts > /dev/null
	@cmp -s results/results.json results/.determinism-a.json && cmp -s results/report.md results/.determinism-a.md \
		&& echo "determinism: PASS (results.json and report.md byte-identical)" \
		|| (rm -f results/.determinism-a.json results/.determinism-a.md; echo "determinism: FAIL"; exit 1)
	@rm -f results/.determinism-a.json results/.determinism-a.md

# The GQL and DDL files have never run against Spanner. Refuse to ship one
# that does not say so in its first line.
query-files:
	@echo "== query files carry the NOT EXECUTED marker =="
	@fail=0; for f in queries/*.gql queries/*.sql; do \
		head -1 $$f | grep -q "NOT EXECUTED" || { echo "missing marker: $$f"; fail=1; }; \
	done; [ $$fail -eq 0 ] && echo "query-files: PASS ($$(ls queries/*.gql queries/*.sql | wc -l | tr -d ' ') files)"

secret-scan:
	@echo "== secret scan =="
	@$(PY) scripts/secret-scan.py

clean:
	rm -f results/results.json results/report.md
