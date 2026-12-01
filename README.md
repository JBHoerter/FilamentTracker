# Filament Tracker

Filament Tracker is a free, open-source inventory workspace for 3D-printing filament. Track individual rolls, tare and filament weights, purchases, and the four slots on an ACE feeder. Search the [public manufacturer registry](registry/vendors.json) without an account. Your own products, rolls and history are end-to-end encrypted.

The intended public site is [filamenttracker.de](https://filamenttracker.de). The app runs independently of that site, with no paid services, tracking or subscriptions.

## Run locally

With Docker and Compose:

```sh
docker compose up --build
```

Open [http://localhost:8080](http://localhost:8080). Compose only publishes the port on loopback and uses a named volume for SQLite. Set `PORT` to change the host port.

Without Docker, use Rust 1.88+ and Node.js 24. From the repository root:

```sh
npm --prefix frontend ci
npm --prefix frontend run build
mkdir -p data
DB_PATH=data/filament.sqlite3 STATIC_DIR=frontend/dist cargo run --manifest-path backend/Cargo.toml --locked
```

Omit `STATIC_DIR` to run a headless API. Loopback HTTP is for local development only. For remote access, an HTTPS reverse proxy is required; see [self-hosting](docs/self-hosting/README.md).

## First steps

1. Create an account using a unique username and a strong password. Save the password: there is no reset or recovery.
2. Select **Log purchase** and choose a registry product, match a barcode, or create a private product manually. A barcode identifies a product, not an individual roll. Camera scanning depends on browser support; manual entry is always available.
3. Record weights and spool changes on the roll detail page. Use **ACE slots** to load, exchange or unload rolls. View measured, nominal and unknown quantities separately.
4. Use **Sync inventory** to refresh from another device. If two updates conflict, sync and reapply the change.

AI-assisted label extraction is not implemented. No labels, barcodes, or private product lookups are uploaded.

## Development

```sh
cargo test --manifest-path backend/Cargo.toml --locked
cargo clippy --manifest-path backend/Cargo.toml --locked --all-targets -- -D warnings
cargo build --manifest-path backend/Cargo.toml --locked
npm --prefix frontend run typecheck
npm --prefix frontend test
npm --prefix frontend run build
npm --prefix frontend run test:e2e
```

- [API guide](docs/api/README.md) and [OpenAPI](docs/api/openapi.json)
- [Cryptographic protocol, serialization and test vectors](docs/cryptography/README.md)
- [Self-hosting, backups and migration](docs/self-hosting/README.md)
- [Privacy notice](docs/privacy.md) and [security reporting](SECURITY.md)
- [Contributing to the vendor registry](CONTRIBUTING.md)

Licensed under the [MIT License](LICENSE).
