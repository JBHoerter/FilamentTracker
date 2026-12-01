import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import Ajv2020 from '../frontend/node_modules/ajv/dist/2020.js';
import {
  addRoll, consumption, emptyVault, findBarcodes, installations, inventory,
  measurements, recordEvent, snapshotProduct,
} from '../frontend/src/domain.ts';
import { decodeVault, encodeVault } from '../frontend/src/serialization.ts';
import { analyticsView, dashboard, rollView } from '../frontend/src/views.ts';

const load = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const registry = await load('../registry/vendors.json');
const registrySchema = await load('../registry/vendors.schema.json');
const vaultSchema = await load('../schemas/vault-v1.schema.json');
const ajv = new Ajv2020({ allErrors: true });

test('public registry is valid and has unique stable IDs and valid spool references', () => {
  const validate = ajv.compile(registrySchema);
  assert.ok(validate(registry), ajv.errorsText(validate.errors));
  const unique = items => assert.equal(new Set(items.map(item => item.id)).size, items.length);
  unique(registry.vendors);
  for (const vendor of registry.vendors) {
    unique(vendor.products ?? []);
    unique(vendor.spool_types ?? []);
    for (const product of vendor.products ?? []) {
      if (product.spool_type_id) assert.ok(vendor.spool_types?.some(spool => spool.id === product.spool_type_id));
    }
  }
});

test('registry snapshots survive registry changes and barcode matching keeps vendor identity', () => {
  const copy = structuredClone(registry);
  const vendor = copy.vendors[0], product = vendor.products[1];
  const privateProduct = snapshotProduct(vendor, product);
  copy.vendors.push({ id: 'another', name: 'Another', products: [{ id: 'other', barcode: product.barcode }] });
  vendor.spool_types[0].components[0].weight_g = 99;
  assert.equal(privateProduct.tare_components[0].weight_g, 23);
  assert.deepEqual(findBarcodes(copy, [privateProduct], product.barcode).public.map(entry => entry.vendor.id), ['sunlu', 'another']);
  assert.equal(findBarcodes(copy, [privateProduct], product.barcode).private.length, 1);
});

test('a correction replaces the previous weight in history and recomputes consumption', () => {
  const vault = emptyVault();
  vault.products.push({ id: 'product', manufacturer: 'Maker', material: 'PLA', tare_components: [] });
  addRoll(vault, { id: 'roll', product_id: 'product', purchased_on: '2026-01-01', packaging: 'spool',
    initial_g: 1000, tare_components: [] });
  const event = (day, action) => recordEvent(vault, 'roll', action, '2026-01-0' + day + 'T00:00:00.000Z');
  assert.throws(() => event(2, { type: 'CORRECTED', gross_g: 950 }), /No measurement/);
  event(2, { type: 'WEIGHED', gross_g: 900 });
  event(3, { type: 'SPOOL_CHANGED', tare_components: [{ name: 'Reusable spool', weight_g: 200 }] });
  event(4, { type: 'CORRECTED', gross_g: 950 });
  assert.equal(inventory(vault)[0].remaining, 950);
  assert.equal(inventory(vault, '2026-01-03T23:59:59.999Z')[0].remaining, 900);
  event(5, { type: 'WEIGHED', gross_g: 1100 });
  const [row] = inventory(vault);
  assert.deepEqual(measurements(row.timeline).map(weight => [weight.timestamp.slice(0, 10), weight.tare, weight.remaining, weight.corrected]),
    [['2026-01-02', 0, 950, true], ['2026-01-05', 200, 900, false]]);
  assert.deepEqual(consumption(row).values.map(value => [value.timestamp.slice(0, 10), value.grams, value.estimated]),
    [['2026-01-02', 50, true], ['2026-01-05', 50, false]]);
  assert.ok(row.timeline.some(item => item.type === 'CORRECTED'));
  assert.match(rollView(vault, 'roll', false), /<small>Corrected<\/small><\/td><td>950 g/);
  assert.match(analyticsView(vault, 'material'), /<li>PLA<strong>100 g<\/strong>/);
  assert.match(dashboard(vault), /<header class="page-heading"><h1>Inventory overview<\/h1><div class="heading-actions">/);
});

test('a saved correction uses its own tare after a spool change', () => {
  const vault = emptyVault();
  const tare_components = [{ name: 'Spool', weight_g: 200 }];
  vault.products.push({ id: 'product', manufacturer: 'Maker', material: 'PLA', tare_components });
  addRoll(vault, { id: 'roll', product_id: 'product', purchased_on: '2026-01-01', packaging: 'spool',
    initial_g: 1000, tare_components });
  const timestamp = day => '2026-01-0' + day + 'T00:00:00.000Z';
  recordEvent(vault, 'roll', { type: 'WEIGHED', gross_g: 330 }, timestamp(2));
  recordEvent(vault, 'roll', { type: 'SPOOL_CHANGED',
    tare_components: [{ name: 'Replacement spool', weight_g: 50 }] }, timestamp(3));
  vault.events.push({ id: 'correction', roll_id: 'roll', timestamp: timestamp(4), type: 'CORRECTED', gross_g: 150, tare_g: 50 });

  const [row] = inventory(decodeVault(encodeVault(vault)));
  assert.equal(row.remaining, 100);
  assert.deepEqual(measurements(row.timeline),
    [{ timestamp: timestamp(2), gross: 150, tare: 50, remaining: 100, corrected: true }]);
  assert.deepEqual(consumption(row).values, [{ timestamp: timestamp(2), grams: 900, estimated: true }]);
});

test('tare snapshots, unknown weights, ACE exchanges, consuming and historical inventory', () => {
  const vendor = registry.vendors[0], product = snapshotProduct(vendor, vendor.products[1]);
  const vault = emptyVault();
  vault.products.push(product);
  vault.spools.push({ id: 'spool-1', name: 'Reusable plastic spool', components: [{ name: 'Plastic spool', weight_g: 187 }] });
  for (const id of ['a', 'b']) {
    addRoll(vault, { id, product_id: product.id, purchased_on: '2026-01-01', packaging: 'refill',
      initial_g: 1000, tare_components: product.tare_components });
  }
  const event = (id, day, action) => recordEvent(vault, id, action, '2026-01-0' + day + 'T00:00:00.000Z');
  event('a', 2, { type: 'SPOOL_CHANGED', reusable_spool_id: 'spool-1', tare_components: [...product.tare_components, ...vault.spools[0].components] });
  assert.throws(() => event('b', 2, { type: 'SPOOL_CHANGED', reusable_spool_id: 'spool-1' }), /already assigned/);
  event('a', 3, { type: 'LOADED', slot: 1, gross_g: 1210 });
  event('a', 4, { type: 'WEIGHED', gross_g: 1035 });
  event('a', 5, { type: 'SPOOL_CHANGED', tare_components: product.tare_components });
  event('b', 6, { type: 'LOADED', slot: 1 });
  event('b', 7, { type: 'LOADED', slot: 2 });
  const rows = inventory(vault);
  assert.deepEqual(rows.map(row => [row.status, row.slot, row.kind]), [['opened', undefined, 'unknown'], ['loaded', 2, 'unknown']]);
  const previous = inventory(vault, '2026-01-04T23:59:59.999Z')[0];
  assert.equal(previous.remaining, 825);
  assert.equal(previous.slot, 1);
  assert.deepEqual(measurements(rows[0].timeline).map(item => item.tare), [210, 210]);
  assert.deepEqual(consumption(rows[0]).values.map(item => [item.grams, item.estimated]), [[175, false]]);
  assert.equal(installations(rows[0].timeline)[0].elapsed, 3 * 86400_000);
  const validate = ajv.compile(vaultSchema);
  const decoded = decodeVault(encodeVault(vault));
  assert.ok(validate(decoded), ajv.errorsText(validate.errors));
  assert.equal(decoded.events.length, vault.events.length);
  decoded.events[0].roll_id = 'different';
  assert.throws(() => decodeVault(encodeVault(decoded)), /invalid relationship/);
});
