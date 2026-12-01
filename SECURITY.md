# Security

Use the repository's [private vulnerability reporting page](https://github.com/JBHoerter/FilamentTracker/security/advisories/new) to report security issues. Include affected versions, impact, and reproducible details using test data only. If private reporting is unavailable, contact a maintainer privately through the repository before posting sensitive details. Do not include real passwords, session tokens, or user vaults.

The server stores OPAQUE authentication records and encrypted data, not passwords, unwrapped keys or plaintext inventory. This protects inventory against server/storage disclosure assuming trusted client code and a secure browser/device. A compromised server can serve malicious client code or roll back/delete data; OPAQUE does not eliminate offline password guessing after server compromise. Use unique, strong passwords and HTTPS whenever not developing on loopback. The project has not undergone an independent security audit.

See the [protocol](docs/cryptography/README.md) and [privacy notice](docs/privacy.md) for exact scope and limitations.
