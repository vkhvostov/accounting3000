COMPOSE=docker compose

.PHONY: build up rebuild down stop restart logs clean backup restore

# Build images without starting containers.
build:
	$(COMPOSE) build

# Start PostgreSQL, the app, and daily DB backups.
up:
	$(COMPOSE) up -d

# Rebuild production image and recreate containers while keeping database data.
rebuild:
	$(COMPOSE) up --build -d

# Stop and remove containers; keep volumes and ./backups.
down:
	$(COMPOSE) down

# Stop containers without removing them.
stop:
	$(COMPOSE) stop

# Recreate containers while preserving stored data.
restart:
	$(COMPOSE) down
	$(COMPOSE) up -d

# Follow container logs.
logs:
	$(COMPOSE) logs -f

# Confirm before deleting database volume. Host backups in ./backups survive.
clean:
	@printf 'Delete database volume? Host backups survive. Type yes to continue: '; \
	if IFS= read -r confirmation && [ "$$confirmation" = "yes" ]; then \
		$(COMPOSE) down --volumes --remove-orphans; \
	else \
		printf 'Cancelled.\n'; \
	fi

# Create an immediate database backup snapshot.
backup:
	$(COMPOSE) run --rm --no-deps backup once

# Replace database from a backup: make restore BACKUP=backups/<snapshot> CONFIRM=--confirm
restore:
	COMPOSE="$(COMPOSE)" sh scripts/restore.sh "$(BACKUP)" "$(CONFIRM)"
