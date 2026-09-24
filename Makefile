.PHONY: help tree portal-check backend-check

help:
	@echo "aliss repository scaffold"
	@echo ""
	@echo "Targets:"
	@echo "  tree  Show the top-level repository layout"
	@echo "  portal-check  Run portal format, lint, type, unit, and build gates"
	@echo "  backend-check Run the case-api tests"

tree:
	@find . -maxdepth 3 -type d -not -path './.git*' | sort

portal-check:
	node --test tests/security/viewer-lifecycle.test.mjs
	npm run format:check --prefix apps/portal-web
	npm run lint --prefix apps/portal-web
	npm run typecheck --prefix apps/portal-web
	npm test --prefix apps/portal-web
	npm run build --prefix apps/portal-web

backend-check:
	dotnet test services/case-api/Aliss.CaseApi.slnx
