# One command runs everything. No cloud project, no credentials, no network.
#
#   make verify
#
# THIS MODULE MUST NEVER RECEIVE REAL CARD DATA. Every account number it uses
# is generated at run time from a documented test range, and `make verify`
# refuses to pass if anything that looks like an account number reaches a log,
# a trace, a message, an export, a backup or a file on disk.

NODE ?= node
NPX  ?= npx
PY   ?= python3

TESTS = tests/synthetic.test.ts tests/boundary.test.ts tests/tokenizer.test.ts \
        tests/kms.test.ts tests/access.test.ts tests/escape.test.ts \
        tests/policy.test.ts tests/controls.test.ts

.PHONY: help verify test typecheck report escape-scan secret-scan clean destroy

help:
	@echo "verify        run everything (no cloud project, no credentials, no network)"
	@echo "test          synthetic gate, boundary, tokenizers, keys, access, escapes, policy, controls"
	@echo "typecheck     strict TypeScript check (needs: npm install)"
	@echo "report        run every experiment -> results/"
	@echo "escape-scan   scan emitted artifacts and every file on disk for account data"
	@echo "secret-scan   credential and account-number scan"
	@echo "clean         remove generated results"
	@echo "destroy       what to delete if you ever run this against a real project"

verify: typecheck test report escape-scan secret-scan
	@echo ""
	@echo "verify: PASS"

test:
	@echo "== boundary, tokenizers, keys, access, escapes, controls =="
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
	@$(NODE) scripts/report.ts

escape-scan:
	@echo "== sensitive-data escape scan =="
	@$(NODE) scripts/escape-scan.ts

secret-scan:
	@echo "== secret scan =="
	@$(PY) scripts/secret-scan.py

clean:
	rm -rf results/*.json results/*.md

destroy:
	@cat docs/DESTROY.md
