# BugPin Makefile
# Usage: make [target]
# Run 'make' or 'make help' for available commands

SHELL := /bin/bash
LOCAL_COMPOSE := docker compose -f deploy/docker-compose.local.yml
PROD_COMPOSE := docker compose -p bugpin -f deploy/docker-compose.yml --project-directory .
REGISTRY := registry.arantic.cloud/bugpin
BUGPIN_TAG ?= latest

.PHONY: help \
        dev dev-core dev-console dev-portal dev-widget build-dev \
        build build-core build-console build-widget check-widget-size \
        build-local local deploy-local logs-local down-local \
        image build-prod prod deploy-prod logs-prod down-prod \
        typecheck typecheck-core typecheck-console typecheck-widget typecheck-shared typecheck-tests \
        test test-core test-console test-widget test-portal test-packages test-tools test-widget-touch knip format \
        seed-all seed-projects seed-user seed-reports seed-feedback \
        seed-clean-all seed-clean-projects seed-clean-user seed-clean-reports seed-clean-feedback \
        clean clean-db clean-uploads clean-data clean-deps clean-all clean-purge \
        version-check bump-version bump-patch bump-minor bump-major \
        release release-widget finalize-widget retag \
        sonar-up sonar sonar-down

# Colors
GREEN := \033[0;32m
BLUE := \033[0;34m
YELLOW := \033[1;33m
RED := \033[0;31m
NC := \033[0m

# Runtime data directory (override with: make clean-db DATA_DIR=/path/to/data)
DATA_DIR ?= data

# ==============================================================================
# Host development
# ==============================================================================

dev:
	@echo "Server: http://localhost:4300"
	@echo "Admin Console HMR: http://localhost:7300/console/"
	@echo "Reporter Portal HMR: http://localhost:7300/reporter-portal/"
	@echo "  (separate origin: set Portal Base URL to http://127.0.0.1:7310)"
	@echo "Do not run make local at the same time."
	@APP_URL=$${APP_URL:-http://localhost:7300} bun run dev

dev-core:
	@APP_URL=$${APP_URL:-http://localhost:7300} bun run dev:core

dev-console:
	@bun run dev:console

dev-portal:
	@bun run dev:portal

dev-widget:
	@bun run dev:widget

build build-dev:
	@bun run build

build-core build-console build-widget:
	@bun run $(subst -,:,$@)

check-widget-size:
	@bun run check:widget-size

# ==============================================================================
# Local containers (deploy/docker-compose.local.yml, with HMR)
# ==============================================================================

build-local:
	@$(LOCAL_COMPOSE) build

local:
	@$(LOCAL_COMPOSE) up -d -V
	@echo "Admin Console HMR: http://localhost:7300/console/"
	@echo "Reporter Portal HMR: http://localhost:7300/reporter-portal/"
	@echo "  (separate origin: set Portal Base URL to http://127.0.0.1:7310)"
	@echo "Logs: make logs-local  Stop: make down-local"
	@echo "Do not run make dev at the same time."

deploy-local: build-local
	@$(MAKE) local

logs-local:
	@$(LOCAL_COMPOSE) logs -f

down-local:
	@$(LOCAL_COMPOSE) down --remove-orphans
	@echo "Local containers removed. ./data was kept."

# ==============================================================================
# Production containers (deploy/docker-compose.yml)
# ==============================================================================

image:
	@if [ -z "$$name" ]; then \
		echo "Usage: make image name=<tag>"; \
		exit 1; \
	fi
	docker buildx build --platform linux/amd64 --target production --push -t "$(REGISTRY)/bugpin:$$name" .

build-prod:
	@for target in core console portal; do \
		docker build --target $$target -t $(REGISTRY)/bugpin-$$target:$(BUGPIN_TAG) . || exit 1; \
	done

prod:
	@BUGPIN_TAG=$(BUGPIN_TAG) $(PROD_COMPOSE) --profile separate-portal up -d --pull never
	@echo "Admin Console: http://localhost:7300/console/"
	@echo "Reporter Portal: http://localhost:7300/reporter-portal/"
	@echo "  (separate origin: set Portal Base URL to http://127.0.0.1:7310)"
	@echo "Logs: make logs-prod  Stop: make down-prod"

deploy-prod: build-prod
	@$(MAKE) prod

logs-prod:
	@$(PROD_COMPOSE) --profile separate-portal logs -f

down-prod:
	@$(PROD_COMPOSE) --profile separate-portal down
	@echo "Production containers removed. Volumes were kept."

# ==============================================================================
# Checks (host)
# ==============================================================================

typecheck:
	@bun run typecheck
	@bun run typecheck:tests

typecheck-core typecheck-console typecheck-widget typecheck-shared typecheck-tests:
	@bun run $(subst -,:,$@)

test:
	@bun run test

test-core test-console test-widget test-portal test-packages test-tools:
	@bun run $(subst -,:,$@)

test-widget-touch:
	@bun run --cwd apps/widget test:touch

knip:
	@bun run knip

format:
	@bun run format

# ==============================================================================
# Seed Data (runs inside bugpin-core-local while it is up, otherwise on the host)
# ==============================================================================

SEED_CONTAINER := bugpin-core-local
SEED_CONTAINER_RUNNING = $(shell docker ps -q --filter name=^$(SEED_CONTAINER)$$ --filter status=running --filter "label=com.docker.compose.project.working_dir=$(CURDIR)/deploy" 2>/dev/null)
# The image holds a build-time copy of scripts/seed, so the current one is copied in before each run.
SEED = $(if $(SEED_CONTAINER_RUNNING),docker exec $(SEED_CONTAINER) mkdir -p /app/scripts/seed && docker cp -q scripts/seed/. $(SEED_CONTAINER):/app/scripts/seed/ && docker exec $(SEED_CONTAINER) bun scripts/seed/seed.ts,bun scripts/seed/seed.ts)

seed-projects seed-user seed-reports seed-feedback seed-clean-all seed-clean-projects seed-clean-user seed-clean-reports seed-clean-feedback: scripts/seed/seed.ts

scripts/seed/seed.ts:
	@echo "Seed commands require the local scripts/seed/seed.ts helper, which is excluded from Git." >&2
	@exit 1

seed-all:
	@$(MAKE) seed-projects seed-user seed-reports seed-feedback

seed-projects:
	@$(SEED) projects

seed-user:
	@$(SEED) users

seed-reports:
	@$(SEED) reports

seed-feedback:
	@$(SEED) feedback

seed-clean-all:
	@$(SEED) clean-all

seed-clean-projects:
	@$(SEED) clean-projects

seed-clean-user:
	@$(SEED) clean-users

seed-clean-reports:
	@$(SEED) clean-reports

seed-clean-feedback:
	@$(SEED) clean-feedback

# ==============================================================================
# Clean
# ==============================================================================

clean:
	@echo "$(BLUE)[INFO]$(NC) Cleaning build artifacts..."
	@rm -rf dist
	@rm -rf apps/core/dist
	@rm -rf apps/console/dist
	@rm -rf apps/portal/dist
	@rm -rf apps/widget/dist
	@echo "$(GREEN)[SUCCESS]$(NC) Build artifacts removed"

clean-db:
	@echo "$(BLUE)[INFO]$(NC) Removing SQLite database files from $(DATA_DIR)/..."
	@rm -f "$(DATA_DIR)/bugpin.db" "$(DATA_DIR)/bugpin.db-wal" "$(DATA_DIR)/bugpin.db-shm"
	@echo "$(GREEN)[SUCCESS]$(NC) Database files removed (uploads and .secret kept)"
	@echo "$(YELLOW)[NOTE]$(NC) Restart the server to recreate and migrate a fresh database"

clean-uploads:
	@echo "$(BLUE)[INFO]$(NC) Removing uploaded files from $(DATA_DIR)/uploads/..."
	@rm -rf "$(DATA_DIR)/uploads"
	@echo "$(GREEN)[SUCCESS]$(NC) Uploads removed (database and .secret kept)"

clean-data:
	@echo "$(YELLOW)[WARN]$(NC) This deletes $(DATA_DIR)/ including the database, uploads, and .secret."
	@echo "$(YELLOW)[WARN]$(NC) Encrypted data and sessions cannot be recovered after .secret is removed."
	@printf "$(YELLOW)Proceed? [y/N]$(NC) "; \
	read -r CONFIRM; \
	if [ "$$CONFIRM" != "y" ] && [ "$$CONFIRM" != "Y" ]; then \
		echo "$(RED)[ABORT]$(NC) clean-data cancelled."; \
		exit 1; \
	fi
	@echo "$(BLUE)[INFO]$(NC) Removing runtime data directory $(DATA_DIR)/..."
	@rm -rf "$(DATA_DIR)"
	@echo "$(GREEN)[SUCCESS]$(NC) Runtime data removed"
	@echo "$(YELLOW)[NOTE]$(NC) Restart the server to recreate data/, .secret, and a fresh database"

clean-deps:
	@echo "$(BLUE)[INFO]$(NC) Removing node_modules..."
	@rm -rf node_modules
	@rm -rf apps/core/node_modules
	@rm -rf apps/console/node_modules
	@rm -rf apps/portal/node_modules
	@rm -rf packages/shared/node_modules
	@rm -rf packages/shared-ui/node_modules
	@rm -rf apps/widget/node_modules
	@rm -rf ee/node_modules
	@echo "$(GREEN)[SUCCESS]$(NC) Dependencies removed"

clean-all: clean clean-deps
	@echo "$(GREEN)[SUCCESS]$(NC) Build artifacts and dependencies removed"

clean-purge: clean clean-deps
	@echo "$(YELLOW)[WARN]$(NC) This also deletes $(DATA_DIR)/ including the database, uploads, and .secret."
	@printf "$(YELLOW)Proceed with full purge? [y/N]$(NC) "; \
	read -r CONFIRM; \
	if [ "$$CONFIRM" != "y" ] && [ "$$CONFIRM" != "Y" ]; then \
		echo "$(RED)[ABORT]$(NC) clean-purge cancelled after build/deps cleanup."; \
		exit 1; \
	fi
	@echo "$(BLUE)[INFO]$(NC) Removing runtime data directory $(DATA_DIR)/..."
	@rm -rf "$(DATA_DIR)"
	@echo "$(GREEN)[SUCCESS]$(NC) Full purge complete (build, deps, and data)"

# ==============================================================================
# Version Management
# ==============================================================================

version-check:
	@echo "$(BLUE)[INFO]$(NC) Checking version consistency..."
	@set -e; \
	ROOT_V=$$(node -p "require('./package.json').version"); \
	CORE_V=$$(node -p "require('./apps/core/package.json').version"); \
	CONSOLE_V=$$(node -p "require('./apps/console/package.json').version"); \
	WIDGET_V=$$(node -p "require('./apps/widget/package.json').version"); \
	echo "  Root:     $$ROOT_V"; \
	echo "  Core:     $$CORE_V"; \
	echo "  Console:  $$CONSOLE_V"; \
	echo "  Widget:   $$WIDGET_V (own versioning)"; \
	echo ""; \
	if [ "$$ROOT_V" = "$$CORE_V" ] && [ "$$ROOT_V" = "$$CONSOLE_V" ]; then \
		echo "$(GREEN)[SUCCESS]$(NC) Root, core, and console versions match: $$ROOT_V"; \
	else \
		echo "$(RED)[ERROR]$(NC) Version mismatch between root, core, or console!"; \
		exit 1; \
	fi

bump-version:
	@if [ -z "$(v)" ]; then \
		echo "$(RED)[ERROR]$(NC) Version required. Usage: make bump-version v=1.0.0"; \
		exit 1; \
	fi
	@node -e "const fs=require('fs');const p='./package.json';const j=JSON.parse(fs.readFileSync(p));j.version='$(v)';fs.writeFileSync(p,JSON.stringify(j,null,2)+'\n');"
	@node -e "const fs=require('fs');const p='./apps/core/package.json';const j=JSON.parse(fs.readFileSync(p));j.version='$(v)';fs.writeFileSync(p,JSON.stringify(j,null,2)+'\n');"
	@node -e "const fs=require('fs');const p='./apps/console/package.json';const j=JSON.parse(fs.readFileSync(p));j.version='$(v)';fs.writeFileSync(p,JSON.stringify(j,null,2)+'\n');"

bump-patch:
	@echo "$(BLUE)[INFO]$(NC) Bumping patch version..."
	@CURRENT_VERSION=$$(node -p "require('./package.json').version" | sed 's/-.*//' ); \
	NEW_VERSION=$$(echo $$CURRENT_VERSION | awk -F. '{$$3 = $$3 + 1;} 1' OFS=.); \
	$(MAKE) bump-version v=$$NEW_VERSION

bump-minor:
	@echo "$(BLUE)[INFO]$(NC) Bumping minor version..."
	@CURRENT_VERSION=$$(node -p "require('./package.json').version" | sed 's/-.*//' ); \
	NEW_VERSION=$$(echo $$CURRENT_VERSION | awk -F. '{$$2 = $$2 + 1; $$3 = 0;} 1' OFS=.); \
	$(MAKE) bump-version v=$$NEW_VERSION

bump-major:
	@echo "$(BLUE)[INFO]$(NC) Bumping major version..."
	@CURRENT_VERSION=$$(node -p "require('./package.json').version" | sed 's/-.*//' ); \
	NEW_VERSION=$$(echo $$CURRENT_VERSION | awk -F. '{$$1 = $$1 + 1; $$2 = 0; $$3 = 0;} 1' OFS=.); \
	$(MAKE) bump-version v=$$NEW_VERSION

release:
	@if [ -z "$(v)" ]; then \
		echo "$(RED)[ERROR]$(NC) Version required."; \
		echo "  Dev:        make release v=X.Y.Z-dev"; \
		echo "  Beta:       make release v=X.Y.Z-beta.N"; \
		echo "  Prod:       make release v=X.Y.Z"; \
		exit 1; \
	fi
	@echo "$(BLUE)================================================$(NC)"
	@echo "$(BLUE)  BugPin Release v$(v)$(NC)"
	@echo "$(BLUE)================================================$(NC)"
	@echo ""
	@set -e; \
	BASE_VERSION=$$(echo "$(v)" | sed 's/-dev.*//'); \
	IS_DEV=$$(echo "$(v)" | grep -qE -- '(-dev|-beta)' && echo true || echo false); \
	BRANCH=$$(git rev-parse --abbrev-ref HEAD); \
	if [ "$$IS_DEV" = "true" ] && [ "$$BRANCH" != "dev" ]; then \
		echo "$(RED)[ERROR]$(NC) Dev releases must be tagged from the dev branch (currently on $$BRANCH)"; \
		exit 1; \
	fi; \
	if [ "$$IS_DEV" = "false" ] && [ "$$BRANCH" != "main" ]; then \
		echo "$(RED)[ERROR]$(NC) Production releases must be tagged from the main branch (currently on $$BRANCH)"; \
		exit 1; \
	fi; \
	if [ "$$IS_DEV" = "false" ] && { ! git cat-file -e "HEAD:Changelog/v$(v).md" 2>/dev/null || ! git diff --quiet HEAD -- "Changelog/v$(v).md"; }; then \
		echo "$(RED)[ERROR]$(NC) Changelog/v$(v).md must be committed without local changes. The release workflow uses it for the GitHub release notes."; \
		exit 1; \
	fi; \
	echo "  Branch:  $$BRANCH"; \
	echo "  Version: $$BASE_VERSION"; \
	echo "  Tag:     v$(v)"; \
	if [ "$$IS_DEV" = "true" ]; then \
		echo "  Images:  $(v), dev"; \
	else \
		echo "  Images:  $(v), latest"; \
	fi; \
	echo ""; \
	printf "$(YELLOW)Proceed? [y/N]$(NC) "; \
	read -r CONFIRM; \
	if [ "$$CONFIRM" != "y" ] && [ "$$CONFIRM" != "Y" ]; then \
		echo "$(RED)[ABORT]$(NC) Release cancelled."; \
		exit 1; \
	fi; \
	echo ""; \
	if [ "$$IS_DEV" = "true" ]; then \
		echo "$(BLUE)[INFO]$(NC) Creating and pushing tag v$(v)..."; \
		git tag -f v$(v); \
		git push origin v$(v) --force; \
		echo ""; \
		echo "$(GREEN)[SUCCESS]$(NC) Dev/beta tag v$(v) pushed — Docker image build triggered."; \
		echo "  Image tags: $(v), dev"; \
		echo "  Version in Docker image will be: $(v)"; \
	else \
		echo "$(BLUE)[INFO]$(NC) Bumping version to $(v)..."; \
		$(MAKE) -s bump-version v=$(v); \
		echo "$(BLUE)[INFO]$(NC) Committing changes..."; \
		git diff --quiet HEAD -- package.json apps/core/package.json apps/console/package.json && echo "$(YELLOW)[SKIP]$(NC) No changes to commit" || \
		git commit -m "chore: bump version to $(v)" -- package.json apps/core/package.json apps/console/package.json; \
		echo "$(BLUE)[INFO]$(NC) Pushing commit to $$BRANCH..."; \
		git push origin $$BRANCH; \
		echo "$(BLUE)[INFO]$(NC) Creating and pushing tag v$(v)..."; \
		git tag v$(v); \
		git push origin v$(v); \
		echo ""; \
		echo "$(GREEN)[SUCCESS]$(NC) Production release v$(v) complete."; \
		echo "  GitHub release and Docker image build triggered."; \
	fi

release-widget finalize-widget: export WIDGET_VERSION = $(v)
release-widget finalize-widget:
	@bash apps/widget/scripts/release.sh "$@"

retag: export RETAG_VERSION = $(v)
retag:
	@if ! [[ "$$RETAG_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-dev|-beta(\.[0-9]+)?)$$ ]]; then \
		echo 'Retag requires X.Y.Z-dev, X.Y.Z-beta, or X.Y.Z-beta.N.' >&2; \
		exit 1; \
	fi
	@if [[ "$$(git branch --show-current)" != dev ]]; then \
		echo 'Run retag from the dev branch.' >&2; \
		exit 1; \
	fi
	@git tag -f "v$$RETAG_VERSION" refs/heads/dev
	@git push --atomic origin refs/heads/dev "+refs/tags/v$$RETAG_VERSION"
	@echo "$(GREEN)[SUCCESS]$(NC) Tag v$$RETAG_VERSION re-pushed to origin"

# ==============================================================================
# Help
# ==============================================================================

help:
	@if [ -t 1 ] && [ -z "$${NO_COLOR:-}" ]; then \
		H=$$'\033[1;34m'; B=$$'\033[1m'; P=$$'\033[36m'; R=$$'\033[0m'; \
	else \
		H=''; B=''; P=''; R=''; \
	fi; \
	section() { printf '\n%s%s%s\n' "$$H" "$$1" "$$R"; }; \
	row() { printf '  %-38s %s\n' "$$1" "$$2"; }; \
	ports() { printf '  %-38s %s%s%s\n' '' "$$P" "$$1" "$$R"; }; \
	printf '%s%s%s\n' "$$B" 'BugPin development commands' "$$R"; \
	section 'Host development'; \
	row 'make dev' 'Server, Admin Console HMR, and Reporter Portal HMR on the host'; \
	ports ':4300 server    :7300 Admin Console    :7310 Reporter Portal'; \
	row 'make dev-core|dev-console|dev-portal' 'Start one of them on the host'; \
	row 'make dev-widget' 'Build the widget in watch mode'; \
	row 'make build-dev' 'Build server, Admin Console, portal, and widget into dist/'; \
	section 'Local containers'; \
	row 'make local' 'Start the Docker stack with HMR, without rebuilding'; \
	ports ':7300 Admin Console HMR    :7310 Reporter Portal HMR'; \
	row 'make deploy-local' 'Rebuild the development image, then start the stack'; \
	row 'make build-local' 'Build the development image'; \
	row 'make logs-local' 'Follow local container logs'; \
	row 'make down-local' 'Remove local containers and keep ./data'; \
	section 'Production containers'; \
	row 'make image name=<tag>' 'Build and push the standalone BugPin image to Harbor'; \
	row 'make build-prod' 'Build the core, console, and portal images (BUGPIN_TAG, default latest)'; \
	row 'make prod' 'Start deploy/docker-compose.yml with those images, portal included'; \
	ports ':7300 Admin Console    :7310 Reporter Portal'; \
	row 'make deploy-prod' 'Build, then start production containers'; \
	row 'make logs-prod' 'Follow production container logs'; \
	row 'make down-prod' 'Remove production containers and keep volumes'; \
	section 'Checks'; \
	row 'make typecheck' 'Type check all components and tests'; \
	row 'make test' 'Run all tests'; \
	row 'make test-widget-touch' 'Run widget touch tests in Chromium'; \
	row 'make knip' 'Find unused code and dependencies'; \
	row 'make format' 'Format with Prettier'; \
	section 'Seed data'; \
	row 'make seed-all' 'Seed projects, users, reports, and feedback'; \
	row 'make seed-projects|seed-user|seed-reports' 'Seed one kind'; \
	row 'make seed-feedback' 'Seed feedback and ratings only'; \
	row 'make seed-clean-all' 'Remove all seeded data'; \
	row 'make seed-clean-projects|user|reports' 'Remove one kind of seeded data'; \
	row 'make seed-clean-feedback' 'Remove seeded feedback and ratings only'; \
	section 'Clean'; \
	row 'make clean' 'Remove build output'; \
	row 'make clean-db' 'Remove the SQLite database files'; \
	row 'make clean-uploads' 'Remove uploaded files'; \
	row 'make clean-data' 'Remove data/ (database, uploads, .secret), asks first'; \
	row 'make clean-deps' 'Remove all node_modules'; \
	row 'make clean-all' 'Remove build output and node_modules'; \
	row 'make clean-purge' 'Remove build output, node_modules, and data/, asks first'; \
	section 'Release'; \
	row 'make version-check' 'Check package.json versions match'; \
	row 'make bump-version v=1.2.3' 'Set the app version (root, core, Admin Console)'; \
	row 'make bump-patch|bump-minor|bump-major' 'Increment that part of the app version'; \
	row 'make release v=1.2.3' 'Tag a production release from main'; \
	row 'make release v=1.2.3-dev' 'Tag a dev release from dev'; \
	row 'make release v=1.2.3-beta.1' 'Tag a beta release from dev'; \
	row 'make retag v=1.2.3-dev' 'Replace a dev or beta tag from dev'; \
	row 'make release-widget v=1.2.3' 'Publish the widget to npm and tag widget-vX.Y.Z'; \
	row 'make finalize-widget v=1.2.3' 'Verify an npm publication and finish pushing its release'; \
	section 'Notes'; \
	printf '  %s\n' \
		'- Run make dev or make local, not both: they use the same ports.' \
		'- The server is not published in local or production containers; use the frontends.'

.DEFAULT_GOAL := help

# ---------------------------------------------------------------------------
# SonarQube (local only): http://localhost:9000
# ---------------------------------------------------------------------------

sonar-up: ## Start local SonarQube on http://localhost:9000
	@$(LOCAL_COMPOSE) --profile sonar up -d sonarqube

sonar: ## Scan the repo into local SonarQube (token in .env.sonar)
	@test -f .env.sonar || (echo -e "$(RED)Missing .env.sonar with SONAR_TOKEN=...$(NC)"; exit 1)
	@docker run --rm --network container:bugpin-sonarqube-local \
		--env-file .env.sonar -e SONAR_HOST_URL=http://localhost:9000 \
		-v "$(CURDIR):/usr/src" sonarsource/sonar-scanner-cli
	@echo -e "$(GREEN)Results: http://localhost:9000/dashboard?id=bugpin$(NC)"

sonar-down: ## Stop local SonarQube (keeps its data)
	@$(LOCAL_COMPOSE) --profile sonar stop sonarqube
