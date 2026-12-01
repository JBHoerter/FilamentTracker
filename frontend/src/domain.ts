export type Range = [number, number];
export interface Component { name: string; weight_g: number }
export interface Profile { speed_mm_s?: Range; nozzle_temperature_c?: Range }
export interface ProductSpecs {
  material?: string; variant?: string; color?: string; color_hex?: string; barcode?: string;
  diameter_mm?: number; nominal_weight_g?: number; bed_temperature_c?: Range; print_profiles?: Profile[];
}
export interface RegistryProduct extends ProductSpecs { id: string; spool_type_id?: string; sources?: string[] }
export interface SpoolType { id: string; name?: string; nominal_weight_g?: number; components?: Component[] }
export interface Vendor { id: string; name: string; website?: string; products?: RegistryProduct[]; spool_types?: SpoolType[]; sources?: string[] }
export interface Registry { schema_version: 1; vendors: Vendor[] }
export interface Product extends ProductSpecs {
  id: string; manufacturer: string; material: string;
  registry?: { vendor_id: string; product_id: string }; tare_components: Component[];
}
export interface ReusableSpool { id: string; name: string; components: Component[] }
export interface Roll {
  id: string; product_id: string; purchased_on: string; price?: { amount: number; currency: string };
  packaging: 'spool' | 'refill'; initial_g?: number; tare_components: Component[]; notes?: string;
}
export const eventTypes = ['PURCHASED', 'LOADED', 'UNLOADED', 'WEIGHED', 'SPOOL_CHANGED', 'DEPLETED', 'DISCARDED', 'CORRECTED'] as const;
export type EventType = typeof eventTypes[number];
export interface InventoryEvent {
  id: string; roll_id: string; timestamp: string; type: EventType; gross_g?: number; tare_g?: number;
  slot?: number; notes?: string; tare_components?: Component[]; reusable_spool_id?: string;
}
export interface Vault {
  schema_version: 1; products: Product[]; rolls: Roll[]; events: InventoryEvent[]; spools: ReusableSpool[];
}
export type RollStatus = 'unopened' | 'opened' | 'loaded' | 'depleted' | 'discarded';

export const emptyVault = (): Vault => ({ schema_version: 1, products: [], rolls: [], events: [], spools: [] });
export const sumTare = (components: Component[]) => components.reduce((total, c) => total + c.weight_g, 0);
export const uuid = () => crypto.randomUUID();

export function snapshotProduct(vendor: Vendor, product: RegistryProduct): Product {
  const { id, spool_type_id, sources: _sources, ...specs } = product;
  return {
    ...structuredClone(specs), id: uuid(), manufacturer: vendor.name, material: product.material ?? 'Unknown',
    registry: { vendor_id: vendor.id, product_id: id },
    tare_components: structuredClone(vendor.spool_types?.find(spool => spool.id === spool_type_id)?.components ?? []),
  };
}

export function registryProducts(registry: Registry) {
  return registry.vendors.flatMap(vendor => (vendor.products ?? []).map(product => ({ vendor, product })));
}

export function findBarcodes(registry: Registry, products: Product[], input: string) {
  const barcode = input.trim();
  if (!barcode) return { private: [], public: [] };
  return {
    private: products.filter(product => product.barcode === barcode),
    public: registryProducts(registry).filter(({ product }) => product.barcode === barcode),
  };
}

export function productName(product: ProductSpecs & { manufacturer?: string }): string {
  return [product.manufacturer, product.material, product.variant, product.color].filter(Boolean).join(' ') || 'Unnamed product';
}

export function history(vault: Vault, rollId: string, until?: string): InventoryEvent[] {
  return vault.events.filter(event => event.roll_id === rollId && (until === undefined || event.timestamp <= until))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

export function rollState(roll: Roll, events: InventoryEvent[]) {
  const weights = effectiveMeasurements(events);
  let status: RollStatus = 'unopened';
  let slot: number | undefined;
  let loadedAt: string | undefined;
  let remaining = roll.initial_g;
  let kind: 'nominal' | 'measured' | 'unknown' = remaining === undefined ? 'unknown' : 'nominal';
  let lastGross: number | undefined;
  let components = roll.tare_components;
  let spool: string | undefined;
  for (const event of events) {
    const weight = weights.get(event);
    if (event.type === 'CORRECTED' && !weight) continue;
    if (event.type === 'LOADED') {
      status = 'loaded'; slot = event.slot; loadedAt = event.timestamp;
    } else if (event.type === 'UNLOADED' || event.type === 'DEPLETED' || event.type === 'DISCARDED') {
      status = event.type === 'UNLOADED' ? 'opened' : event.type === 'DEPLETED' ? 'depleted' : 'discarded';
      slot = loadedAt = undefined;
    } else if (status === 'unopened' && event.type !== 'PURCHASED') {
      status = 'opened';
    }
    if (event.tare_components !== undefined) {
      components = event.tare_components;
      spool = event.reusable_spool_id;
    }
    if (weight) {
      lastGross = weight.gross;
      remaining = weight.remaining;
      kind = 'measured';
    }
    if (event.type === 'DEPLETED') {
      remaining = 0; kind = 'nominal';
    } else if (event.type === 'LOADED' || event.type === 'UNLOADED') {
      if (event.gross_g === undefined) { remaining = undefined; kind = 'unknown'; }
    }
  }
  const percent = remaining !== undefined && roll.initial_g ? Math.min(100, remaining / roll.initial_g * 100) : undefined;
  return { status, slot, loadedAt, remaining, percent, kind, components, spool, lastGross };
}

export function inventory(vault: Vault, until?: string) {
  const products = new Map(vault.products.map(product => [product.id, product]));
  const events = new Map<string, InventoryEvent[]>();
  for (const event of vault.events) {
    if (until && event.timestamp > until) continue;
    const list = events.get(event.roll_id) ?? [];
    list.push(event);
    events.set(event.roll_id, list);
  }
  return vault.rolls.filter(roll => !until || roll.purchased_on <= until.slice(0, 10)).map(roll => {
    const timeline = (events.get(roll.id) ?? []).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    return { roll, product: products.get(roll.product_id)!, timeline, ...rollState(roll, timeline) };
  });
}
export type InventoryRow = ReturnType<typeof inventory>[number];

export function available(row: InventoryRow) {
  return row.status !== 'depleted' && row.status !== 'discarded';
}

export function addRoll(vault: Vault, roll: Roll) {
  if (!vault.products.some(product => product.id === roll.product_id)) throw new Error('Select a product first.');
  if (roll.purchased_on > new Date().toISOString().slice(0, 10)) throw new Error('Purchase date cannot be in the future.');
  vault.rolls.push(roll);
  vault.events.push({
    id: uuid(), roll_id: roll.id, timestamp: roll.purchased_on + 'T00:00:00.000Z', type: 'PURCHASED',
  });
}

type Action = Pick<InventoryEvent, 'type' | 'gross_g' | 'slot' | 'notes' | 'tare_components' | 'reusable_spool_id'>;

export function recordEvent(vault: Vault, rollId: string, action: Action, timestamp = new Date().toISOString()) {
  const rows = inventory(vault);
  const row = rows.find(row => row.roll.id === rollId);
  if (!row || !available(row)) throw new Error('This roll is not available.');
  if (timestamp < (row.timeline.at(-1)?.timestamp ?? '')) throw new Error('An event cannot precede the latest roll event.');
  if (action.type === 'PURCHASED') throw new Error('Use roll registration for purchases.');
  if (action.type === 'LOADED' && (!Number.isInteger(action.slot) || action.slot! < 1 || action.slot! > 4)) throw new Error('Choose an ACE slot.');
  if (action.type === 'UNLOADED' && row.slot === undefined) throw new Error('This roll is not loaded.');
  if ((action.type === 'WEIGHED' || action.type === 'CORRECTED') && action.gross_g === undefined) {
    throw new Error('Enter a gross weight.');
  }
  if (action.reusable_spool_id && (!vault.spools.some(spool => spool.id === action.reusable_spool_id) ||
    rows.some(item => item.roll.id !== rollId && item.spool === action.reusable_spool_id && available(item)))) {
    throw new Error('That reusable spool is already assigned or no longer exists.');
  }
  const correctedTare = action.type === 'CORRECTED' ? measurements(row.timeline).at(-1)?.tare : undefined;
  if (action.type === 'CORRECTED' && correctedTare === undefined) throw new Error('No measurement to correct.');
  const tare = correctedTare ?? sumTare(action.tare_components ?? row.components);
  if (action.gross_g !== undefined && (!Number.isFinite(action.gross_g) || action.gross_g < tare)) {
    throw new Error('Gross weight must be at least the total tare (' + tare + ' g).');
  }
  const append = (id: string, data: Action, tare_g?: number) => {
    vault.events.push({ ...data, id: uuid(), roll_id: id, timestamp, tare_g });
  };
  if (action.type === 'LOADED') {
    if (row.slot === action.slot) throw new Error('This roll is already in that slot.');
    const occupant = rows.find(item => item.slot === action.slot);
    if (occupant) {
      if (timestamp < (occupant.timeline.at(-1)?.timestamp ?? '')) throw new Error('The slot contains a newer event.');
      append(occupant.roll.id, { type: 'UNLOADED', slot: occupant.slot, notes: 'Replaced in ACE' });
    }
    if (row.slot !== undefined) append(rollId, { type: 'UNLOADED', slot: row.slot, notes: 'Moved to another slot' });
  }
  const slot = action.type === 'LOADED' ? action.slot :
    ['UNLOADED', 'DEPLETED', 'DISCARDED'].includes(action.type) ? row.slot : undefined;
  append(rollId, { ...action, slot }, action.gross_g === undefined ? undefined : tare);
}

function effectiveMeasurements(events: InventoryEvent[]) {
  const weights = new Map<InventoryEvent, { timestamp: string; gross: number; tare: number; remaining: number; corrected: boolean }>();
  let latest: InventoryEvent | undefined;
  for (const event of events) {
    if (event.gross_g === undefined || event.tare_g === undefined) continue;
    const corrected = event.type === 'CORRECTED';
    const original = corrected && latest ? latest : event;
    const tare = weights.get(original)?.tare ?? event.tare_g;
    weights.set(original, { timestamp: original.timestamp, gross: event.gross_g, tare,
      remaining: Math.max(0, event.gross_g - tare), corrected });
    latest = original;
  }
  return weights;
}

export function measurements(events: InventoryEvent[]) {
  return [...effectiveMeasurements(events).values()];
}

export function installations(events: InventoryEvent[], now = Date.now()) {
  const result: { slot: number; started: string; elapsed: number; active: boolean }[] = [];
  let active: InventoryEvent | undefined;
  for (const event of events) {
    if (event.type === 'LOADED') active = event;
    if (active?.slot && ['UNLOADED', 'DEPLETED', 'DISCARDED'].includes(event.type)) {
      result.push({ slot: active.slot, started: active.timestamp, elapsed: Date.parse(event.timestamp) - Date.parse(active.timestamp), active: false });
      active = undefined;
    }
  }
  if (active?.slot) result.push({ slot: active.slot, started: active.timestamp, elapsed: now - Date.parse(active.timestamp), active: true });
  return result;
}

export function consumption(row: InventoryRow) {
  const weights = effectiveMeasurements(row.timeline);
  const values: { timestamp: string; grams: number; estimated: boolean }[] = [];
  let previous = row.roll.initial_g;
  let measured = false;
  for (const event of row.timeline) {
    const current = event.type === 'DEPLETED' ? 0 : weights.get(event)?.remaining;
    if (current === undefined) continue;
    if (previous !== undefined && previous > current) {
      values.push({ timestamp: event.timestamp, grams: previous - current, estimated: !measured || event.type === 'DEPLETED' });
    }
    previous = current;
    measured = event.type !== 'DEPLETED';
  }
  return { values, incomplete: row.kind === 'unknown' || row.status === 'discarded' ||
    (row.status !== 'unopened' && row.status !== 'depleted' && weights.size < 2) };
}
