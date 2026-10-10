# One command runs everything. No cloud project, no credentials, no network.
#
#   make verify

NODE ?= node
NPX  ?= npx
PY   ?= python3

TESTS = tests/authorization.test.ts tests/leakage.test.ts tests/lifecycle.test.ts \
        tests/injection.test.ts tests/citations.test.ts tests/audit.test.ts \
        tests/evaluation.test.ts

.PHONY: help verify test typecheck report schema probe secret-scan clean

help:
	@echo "verify        run everything (no cloud project, no credentials, no network)"
	@echo "test          authorization, leakage, lifecycle, injection, citations, audit, evaluation"
	@echo "typecheck     strict TypeScript check (needs: npm install)"
	@echo "report        run the two-world experiment, the windows and the suite -> results/"
	@echo "schema        check evaluation-schema.json against the source"
	@echo "probe         two-world probe demo (see: node scripts/probe.ts --help)"
	@echo "secret-scan   credential scan"
	@echo "clean         remove generated results"

verify: typecheck test report schema secret-scan
	@echo ""
	@echo "verify: PASS"

test:
	@echo "== authorization, leakage, lifecycle, injection, citations, audit, evaluation =="
	$(NODE) --test $(TESTS)

typecheck:
	@echo "== strict type check =="
	@if [ -d node_modules/typescript ]; then \
		$(NPX) tsc --noEmit -p tsconfig.json && echo "typecheck: PASS"; \
	else \
		echo "typecheck: SKIPPED (run 'npm install' to enable)"; \
	fi

report:
	@echo "== two-world experiment, propagation windows, evaluation suite =="
	@$(NODE) scripts/report.ts > /dev/null
	@echo "wrote results/report.md, distinguisher.json, windows.json, evaluation.json"

schema:
	@echo "== exported schema drift check =="
	@$(NODE) scripts/export-schema.ts --check

probe:
	@$(NODE) scripts/probe.ts --retriever post-filter

secret-scan:
	@echo "== secret scan =="
	@$(PY) scripts/secret-scan.py

clean:
	rm -rf results/*.json results/*.md
