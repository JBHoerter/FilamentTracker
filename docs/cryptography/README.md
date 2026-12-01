# Cryptography and serialization v1

## Password protocol

Use RFC 9807 OPAQUE-3DH with OPRF(ristretto255, SHA-512), Ristretto255 key exchange, HKDF-SHA-512 and HMAC-SHA-512. The backend uses `opaque-ke` 4.x; the reference browser client uses the Ristretto build of `@serenity-kit/opaque` 1.1.0. OPAQUE's `credential_identifier` is the canonical, lowercase ASCII username. Use the default OPAQUE client and server identities (their binary public keys), no application context, and UTF-8 password bytes without normalization or trimming.

The OPRF-derived output goes through Argon2id v1.3 (`0x13`), 65,536 KiB memory, 3 iterations, parallelism 4, a 16-byte zero salt, and 64 output bytes. The input to Argon2id is the **OPAQUE OPRF output**, not the raw password. This is Serenity Kit's `memory-constrained` profile. Registration and login use the same parameters. The server does not run the password stretch in a normal handshake: it participates in the blinded OPRF and stores a registration record. New usernames and password changes are described in the [API guide](../api/README.md).

OPAQUE protocol fields are canonical unpadded base64url (RFC 4648 §5), wrapping the RFC 9807 binary messages as serialized by opaque-ke. With this suite, RegistrationRequest is 32 bytes, RegistrationResponse 64 bytes, RegistrationUpload 192 bytes, CredentialRequest (KE1) 96 bytes, CredentialResponse (KE2) 320 bytes, and CredentialFinalization (KE3) 64 bytes. The client receives a 64-byte export key on registration and successful authentication. The PAKE session key is not used as the DEK or sent to the API; successful KE3 verification creates an independent random 256-bit bearer token.

## Inventory encryption

1. Generate a 32-byte DEK from a CSPRNG per account. Derive a 32-byte KEK using HKDF-SHA-256 with the 64 **decoded** export-key bytes as IKM, UTF-8 salt `Filament Tracker KEK salt v1`, and UTF-8 info `Filament Tracker DEK wrapping v1`.
2. Use AES-256-GCM with a fresh independent 12-byte CSPRNG nonce for every encryption, including conflict retries, and a 16-byte authentication tag. Encrypt the raw DEK with the KEK; encrypt UTF-8 vault JSON with the DEK. Append the binary GCM tag to the ciphertext before base64url encoding. No BOM or padding is used. Never reuse a nonce with the same key.
3. For the DEK envelope use UTF-8 AAD `filamenttracker:dek:<account-id>:<key-version>:1`. For the vault use UTF-8 AAD `filamenttracker:vault:<account-id>:<vault-version>:1`. The account ID is the exact unpadded base64url string supplied by the API; versions are ordinary decimal integers without leading zeros. The final `:1` is the encryption format version. Do not include quotes, whitespace or a trailing newline.
4. Transport each record as `{"format_version":1,"nonce":"<base64url>","ciphertext":"<base64url ciphertext concatenated with tag>"}`. Verify the GCM tag and reject unknown formats before using plaintext. A wrapper's ciphertext decodes to exactly 48 bytes.

The vault and wrapper have independent versions. Initial versions are 1. Password changes replace only the OPAQUE record and wrapper under the next key version, not the DEK or vault. Changing the password does not revoke knowledge of the DEK already obtained by a compromised client. Use HTTPS; otherwise an attacker can replace browser code or steal bearer tokens.

## Decrypted inventory format

See [vault-v1.schema.json](../../schemas/vault-v1.schema.json). The root is a JSON object with `schema_version: 1` and arrays `products`, `rolls`, `events` and `spools`. IDs are opaque, unique strings within their entity collections; the reference app generates UUIDs. A roll links to one private product. An event links to one roll and can link to a reusable spool. Imported registry fields and tare weights are snapshots, never interpreted as live references. Missing optional properties are omitted, not null. Amounts are grams unless noted; currency is a three-letter uppercase code, and prices use major units. Temperature and speed range pairs are inclusive and ordered low to high.

Within a roll, derive history by timestamp (UTC ISO 8601 with three millisecond digits), then by array order when timestamps tie. A purchase begins at midnight UTC on its recorded date. Events are append-only and store both gross and tare for each measurement, so later spool changes never rewrite historical values. A `SPOOL_CHANGED` event snapshots the new total tare component list and optional reusable spool ID. Loading uses a one-based slot 1–4; removal, movement or replacement records a matching unload, and discarding/depleting also clears any slot. Consumption is the difference between consecutive available net weights; using a nominal start or a depletion event yields estimates. Unknown intervals are not invented. Unmeasured load/unload clears the current quantity without erasing earlier measurements.

A weighed `CORRECTED` event replaces the latest preceding measurement on that roll. Use the original timestamp and the correction's recorded gross and tare when reconstructing weight history or consumption. The reference app uses the effective measurement's tare when saving a new correction. Both original and correction events remain in the event log. Successive corrections without a new measurement apply to the same original. For older records where a correction has no preceding measurement, retain it as the first measurement.

## Interoperability vectors

Use the [RFC 9807 OPAQUE vectors](https://www.rfc-editor.org/rfc/rfc9807.html#appendix-C) to test your OPAQUE implementation separately. Use [vectors.json](vectors.json) for deterministic HKDF, DEK wrapping, serialization and AES-GCM tests independently of OPAQUE randomness. These public test nonces and keys must never be used in a real account. `tests/crypto.test.mjs` decrypts the fixtures and rejects tampered context and ciphertext; `tests/e2e.mjs` exercises WASM client ↔ Rust server registration/login, verifying matching export keys by unwrapping a DEK that was sealed before login.

## Limits

Server-side disclosure can reveal encrypted sizes, timing, usernames, authentication records, server setup and synchronization/session metadata. It cannot directly reveal the DEK or plaintext, but lets an attacker try password guesses offline. Server compromise can also replace code sent to browsers, delete files or roll back encrypted records. Authenticated encryption detects modification or context substitution, not all rollbacks. The reference app detects a backwards vault version within an unlocked session. Client keys and plaintext are held in memory only; JavaScript cannot guarantee instantaneous erasure of runtime copies. No password recovery or key escrow is implemented.
