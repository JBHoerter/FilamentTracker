# Contributing

Registry-only contributions don't require application code changes:

1. Edit [registry/vendors.json](registry/vendors.json). Add a vendor with a stable lowercase slug `id` and display `name`, or find its existing entry.
2. Add products to its `products` array and spool types to its `spool_types` array. Product and spool type IDs are unique within the vendor. Use new IDs for new products; do not rename shipped identifiers.
3. Add only known public specifications. Use grams, millimetres, °C and mm/s. Store codes as strings to preserve leading zeros. A barcode is scoped to its vendor and is not a unique serial number. Use `spool_type_id` to reference a spool type from the same vendor when known.
4. Document sources in the PR. Never include purchase information, photos with identifying details, private weights or any user's inventory.
5. Run `npm --prefix frontend ci` and `npm --prefix frontend test`, then open a pull request. CI validates the [registry schema](registry/vendors.schema.json), identifier uniqueness and spool references. Existing inventories retain their independently stored snapshots.

For code changes, follow the local checks listed in the [README](README.md). Report security issues privately rather than opening a public issue.
