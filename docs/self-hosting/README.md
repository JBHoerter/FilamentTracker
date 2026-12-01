# Self-hosting

Run `docker compose up --build -d` from the repository root. The single non-root container serves the API and frontend on port 8080. The named volume `filament-data` at `/data` persists the SQLite database. `docker compose down -v` deletes this data. Do not attach the same database to two running replicas; the application has in-memory OPAQUE handshakes and rate limits.

Put an HTTPS reverse proxy in front of the loopback-published port for any remote access. Require TLS for API clients as well as the web app. Configure the proxy to accept at least 6 MiB bodies, set request/concurrency limits, and avoid logging auth headers or request bodies. Rate limits use the directly connected peer address and do not trust forwarded headers. Behind a proxy with a single source IP, enforce per-client limits there and set the application's shared IP limit appropriately. Use the operating system firewall or private network so clients cannot reach the backend directly.

## Configuration

| Setting | Default for binary | Purpose |
|---|---|---|
| `BIND_ADDR` | `127.0.0.1:8080` | Socket to listen on. Container uses `0.0.0.0:8080`; published host port is loopback-only. |
| `DB_PATH` | `filament.sqlite3` | SQLite database path. Create/protect the parent directory before starting. |
| `STATIC_DIR` | unset | Serve the built frontend from this directory. Omit for headless mode; the container normally uses `/app`. |
| `CORS_ORIGINS` | unset | Comma-separated exact allowed origins, including scheme and port. No wildcard or credentialed cookies. |
| `SESSION_TTL_SECONDS` | `43200` | Positive session lifetime, in seconds. |
| `AUTH_ATTEMPTS_PER_MINUTE` | `12` | Positive per-key auth start limit. |

An independently served frontend can change the `api-base` meta tag in `frontend/index.html` before building. Configure the API to allow that frontend origin. Serve the browser bundle as static files over HTTPS; allow WebAssembly in any custom content security policy. Tagged GitHub Actions builds publish versioned and commit-tagged images to GHCR once the repository's package permissions are configured. If distributing an image, make the package public and retain the image digest for reproducible deployments. No remote hosting resources are provisioned by these files.

## Automated encrypted backups

Private application records are already encrypted at rest. The SQLite snapshot also includes the server's OPAQUE setup, verifier records and account metadata, so protect it like the live database and encrypt it at the backup-storage layer. Session hashes are removed from a snapshot. A loss of the OPAQUE setup makes the account records unusable, even with the passwords.

From the repository root, create a consistent online backup using SQLite's backup API:

```sh
docker compose exec -T app filament-tracker --backup "/data/backup-$(date -u +%Y%m%dT%H%M%S).sqlite3"
```

Use a timer or cron to run the command, copy each completed snapshot to protected storage off the container and host, and apply your retention policy. Arrange for restore drills. The backup command requires a new destination file and refuses to overwrite an existing one. A non-container service can invoke the same command with its configured `DB_PATH`.

Restore with the service stopped and a protected copy of the backup. Move the live database and any `-wal`/`-shm` files aside together, then place the snapshot at the configured database path with the service user's ownership and start the service. Do not mix a snapshot with an old WAL. Restored users sign in using the credentials valid as of that snapshot. Never reset the server setup to repair a restore if accounts already exist.

## Personal export and migration

- **Account → Download encrypted vault** retrieves the complete encrypted snapshot, wrapped DEK, account ID and both versions. The encrypted download does not contain the server's OPAQUE setup and is not a standalone backup that can be decrypted with just a password on a new server.
- **Account → Copy to another server** copies a current snapshot from a successfully unlocked account. Configure the destination's `CORS_ORIGINS` to include the source frontend origin. Enter the destination's HTTPS API URL ending in `/api/v1` and an available username and password. The client creates a fresh OPAQUE account and DEK, encrypts the whole inventory locally, and sends the new envelopes. Sign in at the destination and verify your data before deleting the source account, if desired. The destination never receives the source credentials or plaintext.
- For an installation-wide migration, restore an SQLite backup as described above. This preserves OPAQUE setup, all account IDs and encrypted envelopes.
