# One command runs everything. No cloud project, no credentials, no network.
#
#   make verify
#
# Synthetic data only. No real customer, account, phone number or bank appears here.

NODE ?= node
NPX  ?= npx
PY   ?= python3

TESTS = tests/world.test.ts tests/harness.test.ts tests/policy.test.ts \
        tests/claims.test.ts tests/controls.test.ts tests/mutation.test.ts \
        tests/oracle.test.ts tests/sweeps.test.ts

.PHONY: help verify test typecheck report determinism secret-scan clean

help:
	@echo "verify        run everything (no cloud project, no credentials, no network)"
	@echo "test          world, harness guards, policy units, claims, controls, mutations, oracle, sweeps"
	@echo "typecheck     strict TypeScript check (needs: npm install)"
	@echo "report        run every policy, sweep and mutation -> results/"
	@echo "determinism   run the report twice and require byte-identical output"
	@echo "secret-scan   credential and account-number scan"
	@echo "clean         remove generated results"

verify: typecheck test report determinism secret-scan
	@echo ""
	@echo "verify: PASS"

test:
	@echo "== world, harness, policy, claims, controls, mutations, oracle, sweeps =="
	$(NODE) --test $(TESTS)

typecheck:
	@echo "== strict type check =="
	@if [ -d node_modules/typescript ]; then \
		$(NPX) tsc --noEmit -p tsconfig.json && echo "typecheck: PASS"; \
	else \
		echo "typecheck: SKIPPED (run 'npm install' to enable)"; \
	fi

report:
	@echo "== policies, threshold sweep, hold sweep, mutations, oracle =="
	@$(NODE) scripts/report.ts

determinism:
	@echo "== determinism: report twice, compare bytes =="
	@cp results/results.json results/.determinism-a.json
	@cp results/report.md results/.determinism-a.md
	@$(NODE) scripts/report.ts > /dev/null
	@cmp -s results/results.json results/.determinism-a.json && cmp -s results/report.md results/.determinism-a.md \
		&& echo "determinism: PASS (results.json and report.md byte-identical)" \
		|| (rm -f results/.determinism-a.*; echo "determinism: FAIL"; exit 1)
	@rm -f results/.determinism-a.json results/.determinism-a.md

secret-scan:
	@echo "== secret scan =="
	@$(PY) scripts/secret-scan.py

clean:
	rm -rf results/*.json results/*.md
