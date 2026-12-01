# HTTP API v1

The API can run without the official frontend. It returns JSON unless a successful response has no body (`201` for registration completion; `204` for logout, revocation, account deletion and password completion). The full [OpenAPI specification](openapi.json) is served at `GET /api/v1/openapi.json`. External schema references in that document resolve against the API base. Use HTTPS outside localhost.

`GET /api/v1/health` needs no credentials:

```http
HTTP/1.1 200 OK
Content-Type: application/json

{"status":"ok"}
```

`GET /api/v1/vendors` returns the entire public registry; `GET /api/v1/vendors.schema.json` provides its schema. Always match private/public product information locally. Application options like filters do not call the server.

## Registration and sessions

All OPAQUE fields are canonical, URL-safe base64 without padding. See [the protocol](../cryptography/README.md) for the exact suite, parameters, and envelope formats. The username is 3–32 ASCII letters, digits, dots, hyphens or underscores; the server lowercases it. The password is used only by the client.

1. Generate OPAQUE `RegistrationRequest`. Send `{"username":"maker","request":"<RegistrationRequest>"}` to `POST /api/v1/auth/register/start`. Read `challenge`, OPAQUE RegistrationResponse as `response`, and random account `id`.
2. Complete OPAQUE client registration to obtain `RegistrationUpload` and the export key. Generate a random DEK and seal it using the export key. Encrypt the initial vault. Both start at version 1 and bind to the returned account ID. Send `{"challenge":"…","record":"<RegistrationUpload>","wrapped_dek":{…},"vault":{…}}` to `/api/v1/auth/register/finish`. A registered username yields `409 username_unavailable`.
3. Log in: start an OPAQUE handshake, POST `{"username":"maker","request":"<CredentialRequest>"}` to `/api/v1/auth/login/start`. The response includes `challenge` and OPAQUE CredentialResponse as `response`. Complete the client's handshake; POST `{"challenge":"…","finalization":"<CredentialFinalization>"}` to `/api/v1/auth/login/finish`.
4. Store the response `{"token":"…","expires_at":1796139000}` in memory only. `expires_at` is Unix seconds. OPAQUE supplies the same export key as registration. Authenticate subsequent private API requests using `Authorization: Bearer <token>`. Fetch the account metadata (`GET /api/v1/account`) for its ID and username, then retrieve, unwrap and decrypt the vault. The login response for a nonexistent user uses an OPAQUE dummy record so login start alone does not disclose registered users.

Challenges are random, expire in two minutes, are one-time, and are lost if the server restarts. Do not retry a failed finish with the same challenge; restart the handshake. The server rate-limits registration start by IP, login start by IP and username, and password start by account.

Send a bearer token to `POST /api/v1/auth/logout` to revoke it, `POST /api/v1/auth/sessions/revoke` to revoke other tokens, or `DELETE /api/v1/account` to delete the account and every associated session. A client must clear its keys and unlocked state at logout, expiry or session rejection. Bearer tokens are opaque; never decode them for identity or transmit them in URLs.

## Vault synchronization

- `GET /api/v1/vault` returns `{"version":1,"key_version":1,"wrapped_dek":{…},"vault":{…}}` and `ETag: "1"`. Versions are independent positive integers, up to `9007199254740991`. The initial records start at 1.
- `PUT /api/v1/vault` with `If-Match: "1"` and `{"version":2,"vault":{…}}` replaces only the data envelope, which must be encrypted for the **target** version. Successful writes return `{"version":2}` and `ETag: "2"`. The ciphertext limit is 4 MiB including tag; the JSON body limit is 6 MiB.
- The current version must be exactly target version minus one. Optional `If-Match` must be a single strong quoted decimal ETag for that current version (weak or wildcard tags are not supported). A failed comparison returns:

```http
HTTP/1.1 409 Conflict
Content-Type: application/json

{"error":{"code":"version_conflict","message":"Vault changed; fetch the latest version"}}
```

On conflict fetch and decrypt the newest snapshot, and resolve or reapply your changes locally; never just change the version on stale ciphertext. The API does not merge snapshots or process private entities.

## Password changes

1. While authenticated and with the existing DEK unlocked, begin a new OPAQUE registration for the new password. POST `{"request":"<RegistrationRequest>"}` to `/api/v1/account/password/start` with your bearer token. Read `challenge` and `response`.
2. Finish the client registration and rewrap the same DEK with the new export key and the next `key_version`. Do not touch `vault` or its version.
3. POST `{"challenge":"…","record":"<RegistrationUpload>","key_version":2,"wrapped_dek":{…}}` to `/api/v1/account/password/finish` using the same bearer token. The server atomically writes the new record/key envelope and invalidates all sessions. Clear local state and sign in with the new password. A stale key version returns `409`.

Errors are `{"error":{"code":"…","message":"…"}}`. Use status and machine-readable code for dispatch; messages are display text. `401` also sends `WWW-Authenticate: Bearer`; `429` sends `Retry-After` in seconds. Responses under the API are marked `Cache-Control: no-store`. CORS origins are controlled by the server operator.
