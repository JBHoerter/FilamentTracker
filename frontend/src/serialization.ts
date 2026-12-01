import { eventTypes, type Vault } from './domain.ts';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
type Check = (value: unknown) => boolean;
const string: Check = value => typeof value === 'string';
const nonempty: Check = value => typeof value === 'string' && value.trim().length > 0;
const number: Check = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const date: Check = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
const timestamp: Check = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const hex: Check = value => typeof value === 'string' && /^#[a-f\d]{6}$/i.test(value);
const optional = (check: Check): Check => value => value === undefined || check(value);
const list = (check: Check): Check => value => Array.isArray(value) && value.every(check);
const shape = (fields: Record<string, Check>): Check => value =>
  typeof value === 'object' && value !== null && !Array.isArray(value) &&
  Object.entries(fields).every(([key, check]) => check((value as Record<string, unknown>)[key]));
const range: Check = value => Array.isArray(value) && value.length === 2 && value.every(number) && value[0] <= value[1];
const components = list(shape({ name: nonempty, weight_g: number }));
const specifications = {
  variant: optional(string), color: optional(string), color_hex: optional(hex), barcode: optional(string),
  diameter_mm: optional(number), nominal_weight_g: optional(number), bed_temperature_c: optional(range),
  print_profiles: optional(list(shape({ speed_mm_s: optional(range), nozzle_temperature_c: optional(range) }))),
};
const product = shape({
  ...specifications, id: nonempty, manufacturer: nonempty, material: nonempty,
  registry: optional(shape({ vendor_id: nonempty, product_id: nonempty })), tare_components: components,
});
const roll = shape({
  id: nonempty, product_id: nonempty, purchased_on: date, initial_g: optional(number),
  packaging: value => value === 'refill' || value === 'spool', notes: optional(string), tare_components: components,
  price: optional(shape({ amount: number, currency: value => typeof value === 'string' && /^[A-Z]{3}$/.test(value) })),
});
const event = shape({
  id: nonempty, roll_id: nonempty, timestamp, type: value => eventTypes.some(type => type === value),
  gross_g: optional(number), tare_g: optional(number), notes: optional(string), tare_components: optional(components),
  slot: optional(value => typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 4),
  reusable_spool_id: optional(nonempty),
});
const vaultShape = shape({
  schema_version: value => value === 1, products: list(product), rolls: list(roll), events: list(event),
  spools: list(shape({ id: nonempty, name: nonempty, components })),
});

export function encodeVault(value: Vault) {
  return encoder.encode(JSON.stringify(value));
}

export function decodeVault(bytes: Uint8Array): Vault {
  const value: unknown = JSON.parse(decoder.decode(bytes));
  if (!vaultShape(value)) throw new Error('Invalid or unsupported inventory format.');
  const vault = value as Vault;
  const unique = (items: { id: string }[]) => {
    const ids = new Set(items.map(item => item.id));
    if (ids.size !== items.length) throw new Error('The vault contains duplicate identifiers.');
    return ids;
  };
  const products = unique(vault.products), rolls = unique(vault.rolls), spools = unique(vault.spools);
  unique(vault.events);
  if (vault.rolls.some(roll => !products.has(roll.product_id)) ||
      vault.events.some(event => !rolls.has(event.roll_id) ||
        (event.reusable_spool_id !== undefined && !spools.has(event.reusable_spool_id)) ||
        ((event.gross_g === undefined) !== (event.tare_g === undefined)) ||
        (event.type === 'LOADED' && event.slot === undefined))) {
    throw new Error('The vault contains an invalid relationship or event.');
  }
  return vault;
}
