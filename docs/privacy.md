# Privacy notice

This notice describes the open-source Filament Tracker application. An operator of a publicly deployed installation must provide its own operator/contact details, retention policy, and applicable legal notices. The code repository is not itself an inventory hosting service.

**What the server sees:** username, random account ID, OPAQUE protocol records and encrypted messages, encrypted vault and key envelopes, their sizes, synchronization versions, and session expiry metadata. The service uses the incoming connection's IP in short-lived in-memory rate limits. Reverse proxies and hosting providers may separately observe IP addresses and request timing; operators should minimize access logging and never log headers or request bodies.

**What stays on the device:** plaintext inventory, price information, roll weights and events, private product identifiers, barcode matching, unwrapped encryption keys, and camera input. Camera access is optional. The app does not use tracking, ads, analytics telemetry, cookies, or browser storage to keep your session or inventory. Reloading the app requires sign-in. A compromised browser, extension, device or delivered app can still read private data when the user unlocks the inventory.

**Your controls:** download the ciphertext from Account, copy your inventory to another installation, revoke other sessions, or delete your account. Deletion removes the live account and sessions; encrypted copies may remain in operator backups until the operator's retention period expires. There is no password recovery or key escrow.
