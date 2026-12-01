import { available, consumption, installations, inventory, measurements, productName, registryProducts, sumTare,
  type InventoryEvent, type InventoryRow, type Registry, type RollStatus, type Vault } from './domain.ts';
import { icon } from './icons.ts';
import { card, componentField, duration, empty, escape as e, field, grams, heading, humanDate, humanEvent, input,
  label, nav, num, option, pill, quantity, select, specs, swatch } from './ui-helpers.ts';

const addRollLink = () => nav('new', icon('add') + ' Log purchase', 'button primary');
const states: RollStatus[] = ['unopened', 'opened', 'loaded', 'depleted', 'discarded'];
const filters = ['manufacturer', 'material', 'color'] as const;
const filterLabels = { manufacturer: 'Manufacturer', material: 'Material', color: 'Colour' };
const money = (amount: number, currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
const range = (values: number[]) => values.length ? Math.max(...values) : 0;
const stamp = (date: string) => '<time datetime="' + e(date) + '">' + e(humanDate(date)) + '</time>';
const rollLink = (row: InventoryRow, caption: string, classes = 'text-link', weigh = false) =>
  '<a href="#roll" class="' + classes + '" data-action="open-roll" data-value="' + e(row.roll.id) +
  '" data-weigh="' + weigh + '">' + caption + '</a>';
const count = (quantity: number, unit: string) => quantity + ' ' + unit + (quantity === 1 ? '' : 's');
const note = (text: string) => '<p class="soft">' + text + '</p>';

function stat(name: string, value: string, hint: string, glyph: Parameters<typeof icon>[0], tint: string) {
  return '<section class="stat"><div class="stat-icon ' + tint + '">' + icon(glyph) + '</div><div><p>' + name + '</p><strong>' +
    value + '</strong><small>' + hint + '</small></div></section>';
}

function total(rows: InventoryRow[]) {
  return rows.reduce((sum, row) => sum + (row.remaining ?? 0), 0);
}

function slots(rows: InventoryRow[], detailed = false) {
  return '<div class="slots">' + Array.from({ length: 4 }, (_, index) => {
    const slot = index + 1;
    const row = rows.find(row => row.slot === slot);
    return '<article class="slot' + (row ? ' occupied' : '') + '"><div class="slot-top"><span>SLOT 0' + slot + '</span>' +
      '<span class="slot-dot"></span></div><div class="slot-spool">' + icon('spool') + '</div>' +
      '<strong>' + (row ? e(productName(row.product)) : 'Empty slot') + '</strong><small>' +
      (row ? grams(row.remaining) + ' · ' + duration(Date.now() - Date.parse(row.loadedAt!)) : 'Ready to load') + '</small>' +
      (detailed && row ? rollLink(row, 'View / unload', 'button secondary small') : '') + '</article>';
  }).join('') + '</div>';
}

function timeline(events: InventoryEvent[], rows?: InventoryRow[]) {
  return events.length ? '<ul class="timeline">' + events.map(event => {
    const row = rows?.find(item => item.roll.id === event.roll_id);
    return '<li><span class="timeline-dot"></span><div><strong>' + e(label(humanEvent(event.type))) + '</strong>' +
      (row ? ' · ' + rollLink(row, e(productName(row.product))) : '') +
      (event.slot ? ' · Slot ' + event.slot : '') +
      (event.gross_g !== undefined ? ' · ' + grams(event.gross_g) + ' gross' : '') +
      (event.notes ? '<small>' + e(event.notes) + '</small>' : '') + '</div>' + stamp(event.timestamp) + '</li>';
  }).join('') + '</ul>' : note('Nothing recorded yet.');
}

function chart(values: { label: string; value: number }[]) {
  const max = Math.max(1, range(values.map(item => item.value)));
  return '<div class="chart">' + values.map(item => {
    const height = Math.min(100, item.value / max * 100);
    return '<div class="bar-col"><div class="bar-track"><div class="bar" style="--height:' + height + '%" title="' +
      grams(item.value) + '"></div></div><span>' + e(item.label) + '</span><small>' + grams(item.value) + '</small></div>';
  }).join('') + '</div>';
}

function weekChart(rows: InventoryRow[]) {
  const values = rows.flatMap(row => consumption(row).values);
  const now = Date.now();
  return chart(Array.from({ length: 6 }, (_, index) => {
    const end = now - (5 - index) * 604_800_000, start = end - 604_800_000;
    return { label: new Date(start).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      value: values.filter(value => Date.parse(value.timestamp) > start && Date.parse(value.timestamp) <= end).reduce((sum, value) => sum + value.grams, 0) };
  }));
}

export function dashboard(vault: Vault) {
  const rows = inventory(vault);
  const active = rows.filter(available);
  const loaded = active.filter(row => row.slot !== undefined).length;
  const unknown = active.filter(row => row.kind === 'unknown').length;
  const low = active.filter(row => row.remaining !== undefined && (row.percent === undefined ? row.remaining < 200 : row.percent <= 20));
  const latest = [...vault.events].sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 5);
  return heading('WORKSPACE / OVERVIEW', 'Inventory overview', 'A quick look at what’s on the shelf and what’s in your printer.', addRollLink()) +
    '<div class="stats">' + stat('Known filament', num(total(active) / 1000, 2) + ' kg', count(unknown, 'roll') + ' without a current weight', 'spool', 'mint') +
    stat('Available rolls', String(active.length), 'Across ' + count(new Set(active.map(row => row.product.id)).size, 'product'), 'boxes', 'lilac') +
    stat('ACE slots in use', loaded + ' / 4', count(4 - loaded, 'slot') + ' open', 'ace', 'gold') +
    stat('Running low', String(low.length), 'At or below 20% (or <200 g)', 'analytics', 'coral') + '</div>' +
    '<div class="dashboard-grid">' + card('ACE configuration', 'The four slots in your filament feeder.', slots(rows) +
      '<div class="card-footer">' + nav('ace', 'Manage ACE ' + icon('arrow'), 'text-link') + '</div>') +
    card('Filament usage', 'Recorded or estimated consumption across the last six weeks.', weekChart(rows) +
      '<div class="card-footer">' + nav('analytics', 'Open analytics ' + icon('arrow'), 'text-link') + '</div>') +
    card('Recent activity', 'The latest events in your inventory.', timeline(latest, rows)) +
    card('Running low', 'Keep an eye on the rolls you may need to replace.', low.length ?
      '<ul class="compact-list">' + low.map(row => '<li>' + rollLink(row, swatch(row.product.color_hex) + e(productName(row.product))) +
      '<strong>' + grams(row.remaining) + '</strong></li>').join('') + '</ul>' : note('No rolls below the threshold.')) + '</div>';
}

export function inventoryView(vault: Vault, selected: Record<string, string>) {
  const date = selected.date;
  const all = inventory(vault, date ? date + 'T23:59:59.999Z' : undefined);
  const rows = all.filter(row => filters.every(key => !selected[key] || row.product[key] === selected[key]) &&
    (!selected.status || row.status === selected.status));
  const grouped = new Map<string, { name: string; items: InventoryRow[] }>();
  const group = selected.group || 'product';
  for (const row of rows.filter(available)) {
    const name = group === 'color' ? row.product.color || 'Unspecified colour' :
      group === 'material' ? row.product.material : productName(row.product);
    const key = group === 'product' ? row.product.id : name;
    const existing = grouped.get(key);
    if (existing) existing.items.push(row);
    else grouped.set(key, { name, items: [row] });
  }
  const table = rows.length ? '<div class="table-scroll"><table><thead><tr><th>Roll / product</th><th>State</th><th>Remaining</th><th>Purchased</th><th>Actions</th></tr></thead><tbody>' +
    rows.map(row => '<tr><td><strong class="product-label">' + swatch(row.product.color_hex) + '<span>' + e(productName(row.product)) +
    '<small>' + label(row.roll.packaging) + ' · ' + e(row.roll.id.slice(0, 8)) + '</small></span></strong></td><td>' + pill(row.status) +
    '</td><td><strong>' + grams(row.remaining) + '</strong><small>' + (row.percent === undefined ? '' : num(row.percent) + '% · ') +
    label(row.kind) + '</small></td><td>' + stamp(row.roll.purchased_on) + '</td><td>' +
    rollLink(row, 'Details ' + icon('arrow')) +
    (!date && available(row) ? '<br>' + rollLink(row, 'Weigh', 'text-link', true) : '') + '</td></tr>').join('') + '</tbody></table></div>' :
    empty('No matching rolls', all.length ? 'Try changing the inventory filters.' : 'Add a purchased roll to begin tracking filament.', addRollLink());
  return heading('WORKSPACE / STOCK', 'Inventory', 'Track each physical roll, not just the products you buy.', addRollLink()) +
    '<form id="filters" class="filters">' + filters.map(key => field(filterLabels[key], select(key, option('', 'All') +
      [...new Set(all.map(row => row.product[key]).filter((name): name is string => Boolean(name)))].sort()
        .map(name => option(name, name, selected[key])).join('')))).join('') +
    field('State', select('status', option('', 'All') + states.map(status => option(status, label(status), selected.status)).join(''))) +
    field('As of (UTC)', input('date', 'type="date" value="' + e(date) + '"')) + '<button class="button secondary">Apply</button></form>' +
    card('Rolls', rows.length + ' matching ' + (rows.length === 1 ? 'roll' : 'rolls'), table) +
    '<form id="groups" class="group-form">' + field('Group available stock by', select('group', option('product', 'Product', group) +
      option('material', 'Material', group) + option('color', 'Colour', group))) + '<button class="button secondary">Group</button></form>' +
    card('Available stock totals', 'Known measured and nominal grams. Rolls without a current weight are counted separately.',
      grouped.size ? '<ul class="compact-list">' + [...grouped.values()].map(({ name, items }) => '<li><span>' + e(name) + '</span><strong>' +
        grams(total(items)) + ' · ' + items.length + ' rolls · ' + items.filter(row => row.remaining === undefined).length + ' unknown</strong></li>').join('') + '</ul>' : note('No available rolls.'));
}

function actionForm(row: InventoryRow, setWeigh: boolean, spools: Vault['spools']) {
  const events = ['WEIGHED', 'LOADED', 'UNLOADED', 'SPOOL_CHANGED', 'DEPLETED', 'DISCARDED', 'CORRECTED'];
  return '<form id="event" data-id="' + e(row.roll.id) + '" class="form-grid">' +
    field('Event', select('type', events.map(type => option(type, label(humanEvent(type)), setWeigh ? 'WEIGHED' : undefined)).join(''))) +
    field('Destination slot (loading only)', select('slot', option('', 'Choose a slot') +
      Array.from({ length: 4 }, (_, index) => option(String(index + 1), 'Slot ' + (index + 1))).join(''))) +
    field('Gross weight (g)', quantity('gross', undefined, 'Optional except for weighing')) +
    field('Notes', input('notes', 'maxlength="500" placeholder="Optional"')) +
    '<div class="wide spool-options" hidden>' + componentField('Base tare components (without a reusable spool)', row.spool ?
      (row.timeline.filter(event => event.tare_components).at(-1)?.tare_components ?? row.roll.tare_components)
        .slice(0, Math.max(0, row.components.length - (spools.find(spool => spool.id === row.spool)?.components.length ?? 0))) : row.components) +
    field('Reusable spool', select('spool_id', option('', 'None / remove') + spools.map(spool => option(spool.id, spool.name, row.spool)).join(''))) +
    '</div><button class="button primary">Save event</button></form>';
}

export function rollView(vault: Vault, id: string, weigh: boolean) {
  const row = inventory(vault).find(item => item.roll.id === id);
  if (!row) return heading('WORKSPACE / STOCK', 'Roll not found', 'It may belong to a different inventory.', nav('inventory', 'Back to inventory'));
  const weights = measurements(row.timeline);
  const sessions = installations(row.timeline);
  return heading('WORKSPACE / ROLL', e(productName(row.product)), e(row.roll.id), nav('inventory', 'Back to inventory')) +
    '<div class="stats three">' + stat('Remaining', grams(row.remaining), label(row.kind) + (row.percent === undefined ? '' : ' · ' + num(row.percent) + '%'), 'spool', 'mint') +
    stat('Status', label(row.status), row.slot ? 'ACE slot ' + row.slot : label(row.roll.packaging), 'boxes', 'lilac') +
    stat('Current tare', grams(sumTare(row.components)), count(row.components.length, 'component'), 'ace', 'gold') + '</div>' +
    '<div class="dashboard-grid">' +
    card('Roll & product', 'Purchased ' + e(humanDate(row.roll.purchased_on)) + (row.roll.price ?
      ' · ' + e(money(row.roll.price.amount, row.roll.price.currency)) : '') + ' · Latest measured gross: ' + grams(row.lastGross),
      specs(row.product) + (row.roll.notes ? note(e(row.roll.notes)) : '') +
      (row.components.length ? '<ul class="compact-list">' + row.components.map(component =>
        '<li>' + e(component.name) + '<strong>' + grams(component.weight_g) + '</strong></li>').join('') + '</ul>' : '')) +
    (available(row) ? card('Record event', 'Measurements store the tare at the time of the event.', actionForm(row, weigh, vault.spools)) : '') +
    card('Weight history', 'Net weight and change since the preceding measurement.', weights.length ?
      '<div class="table-scroll"><table><thead><tr><th>Date</th><th>Gross</th><th>Tare</th><th>Net</th><th>Net decrease</th></tr></thead><tbody>' +
      weights.map((item, i) => '<tr><td>' + stamp(item.timestamp) + '</td><td>' + grams(item.gross) + '</td><td>' + grams(item.tare) +
      '</td><td>' + grams(item.remaining) + '</td><td>' + (item.corrected ? 'Correction' : i ? grams(weights[i - 1].remaining - item.remaining) : '—') +
      '</td></tr>').join('') + '</tbody></table></div>' : note('No measurements yet.')) +
    card('ACE installations', 'Slot assignment, installation date and duration.', sessions.length ? '<ul class="compact-list">' +
      sessions.map(session => '<li><span>Slot ' + session.slot + ' · ' + stamp(session.started) + '</span><strong>' +
      duration(session.elapsed) + (session.active ? ' · Active' : '') + '</strong></li>').join('') + '</ul>' : note('Never installed.')) +
    card('Event timeline', 'Every event, most recent first.', timeline([...row.timeline].reverse()), 'wide') + '</div>';
}

export function aceView(vault: Vault, registry: Registry) {
  const rows = inventory(vault);
  const current = rows.filter(available);
  return heading('WORKSPACE / HARDWARE', 'ACE slots', 'Manage filament in all four feeder positions.') +
    card('Current configuration', 'Load, unload or replace a roll in any slot.', slots(rows, true)) +
    '<div class="dashboard-grid">' +
    card('Load or replace', 'Replacing a roll records an automatic unload. Add the optional weight of the roll being loaded.',
      current.length ? '<form id="load" class="form-grid">' + field('Roll', select('roll_id', current.map(row =>
        option(row.roll.id, productName(row.product) + ' · ' + row.roll.id.slice(0, 8))).join(''))) +
        field('Slot', select('slot', [1, 2, 3, 4].map(slot => option(String(slot), 'Slot ' + slot)).join(''))) +
        field('Gross weight (g)', quantity('gross')) + '<button class="button primary">Load roll</button></form>' : note('Log a roll to use this feature.')) +
    card('Reusable spools', 'Register a physical spool here, then attach or remove it in a roll’s spool change event.',
      (vault.spools.length ? '<ul class="compact-list">' + vault.spools.map(spool => '<li><span>' + e(spool.name) +
      '</span><strong>' + grams(sumTare(spool.components)) + '</strong></li>').join('') + '</ul>' : '') +
      '<form id="spool" class="form-grid">' + field('Spool name', input('name', 'required maxlength="100"')) +
      field('Use registry tare (optional)', select('spool_template', option('', 'Manual tare') + registry.vendors.flatMap(vendor =>
        (vendor.spool_types ?? []).map(spool => option(encodeURIComponent(vendor.id) + '/' + encodeURIComponent(spool.id),
          vendor.name + ' · ' + (spool.name ?? spool.id)))).join(''))) +
      componentField('Tare components') + '<button class="button secondary">Add spool</button></form>') +
    card('Assignment history', 'Most recent ACE actions across all rolls.',
      timeline([...vault.events].filter(event => event.slot).sort((a, b) => b.timestamp.localeCompare(a.timestamp)), rows), 'wide') + '</div>';
}

export function analyticsView(vault: Vault, grouping: string) {
  const rows = inventory(vault);
  const active = rows.filter(available);
  const recorded = rows.map(row => ({ row, ...consumption(row) }));
  const samples = recorded.flatMap(item => item.values);
  const estimated = samples.some(sample => sample.estimated), missing = recorded.some(item => item.incomplete);
  const now = Date.now();
  const date = new Date(now);
  const weekStart = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  const periods = [['This week', weekStart], ['This month', Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)],
    ['This year', Date.UTC(date.getUTCFullYear(), 0, 1)]] as const;
  const month = samples.filter(item => Date.parse(item.timestamp) >= now - 30 * 86_400_000).reduce((sum, item) => sum + item.grams, 0);
  const rate = month / 30;
  const totals = new Map<string, number>(), costs = new Map<string, number>();
  const key = grouping === 'manufacturer' || grouping === 'color' ? grouping : 'material';
  for (const { row, values } of recorded) {
    const group = row.product[key] || 'Unspecified';
    totals.set(group, (totals.get(group) ?? 0) + values.reduce((sum, value) => sum + value.grams, 0));
    if (row.roll.price) costs.set(row.roll.price.currency, (costs.get(row.roll.price.currency) ?? 0) + row.roll.price.amount);
  }
  return heading('WORKSPACE / INSIGHTS', 'Analytics', 'Consumption, purchasing and estimates based on your roll history.') +
    '<div class="notice">' + (estimated ? 'Includes estimated consumption from nominal starting weights or depletion. ' : '') +
    (missing ? 'Some usage is unknown because of missing weights or discarded rolls. ' : '') +
    'Usage is attributed to the later date in each interval. Totals cannot capture unmeasured usage.</div>' +
    '<div class="stats three">' + periods.map(([name, start], index) => stat(name,
      grams(samples.filter(item => Date.parse(item.timestamp) >= start).reduce((sum, item) => sum + item.grams, 0)),
      (estimated || missing ? 'Estimated / partial' : 'Recorded usage') + ' · UTC', 'analytics', ['mint', 'lilac', 'gold'][index])).join('') + '</div>' +
    '<div class="dashboard-grid">' + card('Consumption over time', 'Six rolling weeks, grams of tracked consumption.', weekChart(rows)) +
    card('Inventory forecast', 'Based on tracked consumption over the last 30 days and the known remaining inventory.',
      note('Average: <strong>' + (rate ? grams(rate) + '/day' : 'Not enough data') + '</strong>') +
      note('Estimated lifetime: <strong>' + (rate && total(active) ? num(total(active) / rate) + ' days' : 'Not enough data') + '</strong>')) +
    card('Consumption by group', 'Cumulative tracked consumption in grams.', '<form id="analytics" class="inline-form">' +
      field('Group by', select('group', filters.map(item => option(item, filterLabels[item], key)).join(''))) +
      '<button class="button secondary">Apply</button></form>' +
      (totals.size ? '<ul class="compact-list">' + [...totals].sort((a, b) => b[1] - a[1]).map(([group, sum]) =>
        '<li>' + e(group) + '<strong>' + grams(sum) + '</strong></li>').join('') + '</ul>' : note('No consumption data.'))) +
    card('Expenditure', 'Recorded spending by currency; unpriced purchases are excluded.',
      costs.size ? '<ul class="compact-list">' + [...costs].map(([currency, sum]) => '<li>' + e(currency) +
      '<strong>' + e(money(sum, currency)) + '</strong></li>').join('') + '</ul>' : note('No priced purchases yet.')) +
    card('Purchase history', 'The purchase date and price of each roll.', rows.length ? '<ul class="compact-list">' +
      [...rows].sort((a, b) => b.roll.purchased_on.localeCompare(a.roll.purchased_on)).map(row =>
        '<li><span>' + stamp(row.roll.purchased_on) + ' · ' + rollLink(row, e(productName(row.product))) +
        '</span><strong>' + (row.roll.price ? e(money(row.roll.price.amount, row.roll.price.currency)) : 'Unpriced') + '</strong></li>').join('') +
      '</ul>' : note('No purchases yet.'), 'wide') +
    card('All inventory events', 'The complete cross-roll history, latest first.',
      timeline([...vault.events].sort((a, b) => b.timestamp.localeCompare(a.timestamp)), rows), 'wide') + '</div>';
}

export function catalogue(registry: Registry, search: string, signedIn: boolean, failed: boolean) {
  const needle = search.toLowerCase();
  const vendors = registry.vendors.map(vendor => {
    const vendorMatch = vendor.name.toLowerCase().includes(needle);
    const products = (vendor.products ?? []).filter(product => vendorMatch || [product.material, product.color, product.barcode, product.variant]
      .some(item => item?.toLowerCase().includes(needle)));
    return { vendor, products, visible: vendorMatch || products.length > 0 };
  }).filter(item => item.visible);
  return heading('PUBLIC / REFERENCE LIBRARY', 'Vendor catalogue', 'Browse open manufacturer data and spool specifications. No account needed.',
    '<a class="button secondary" href="https://github.com/JBHoerter/FilamentTracker">Contribute on GitHub ' + icon('arrow') + '</a>') +
    '<form id="catalogue-search" class="inline-form"><label><span>Search catalogue</span>' + input('q',
      'type="search" placeholder="Material, colour, manufacturer or barcode" value="' + e(search) + '"') +
    '</label><button class="button primary">' + icon('search') + ' Search</button></form>' +
    (failed ? '<div class="notice error">The public registry could not be loaded. <button data-action="registry" class="button secondary">Retry</button></div>' :
    vendors.length ? vendors.map(({ vendor, products }) => card(e(vendor.name), products.length + ' products · ' +
      (vendor.spool_types?.length ?? 0) + ' spool types', '<div class="product-grid">' + products.map(product =>
      '<article class="product-card"><h3>' + swatch(product.color_hex) + e(productName(product)) + '</h3>' + specs(product) +
      (signedIn ? '<a href="#new" class="text-link" data-action="use-registry" data-value="' +
        e(encodeURIComponent(vendor.id) + '/' + encodeURIComponent(product.id)) + '">Use product ' + icon('arrow') + '</a>' : '') +
      '</article>').join('') + '</div>' +
      (vendor.spool_types?.length ? '<h3 class="subheading">Spool types</h3><ul class="compact-list">' + vendor.spool_types.map(spool =>
      '<li><span>' + e(spool.name ?? spool.id) + '<small>' + e((spool.components ?? []).map(item => item.name + ': ' + grams(item.weight_g)).join(' · ')) +
      '</small></span><strong>' + (spool.components?.length ? grams(sumTare(spool.components)) + ' tare' : 'Unknown tare') + '</strong></li>').join('') +
      '</ul>' : '') + (vendor.website && /^https?:\/\//i.test(vendor.website) ?
        '<a class="text-link" href="' + e(vendor.website) + '" rel="noreferrer">Manufacturer website ' + icon('arrow') + '</a>' : ''), 'vendor-card')).join('') :
    empty('No matching entries', 'Try searching by material, colour, manufacturer or barcode.'));
}

export function newRoll(vault: Vault, registry: Registry, reference: string, chosen?: import('./domain.ts').Product) {
  const all = registryProducts(registry);
  const value = (key: 'manufacturer' | 'material' | 'variant' | 'color' | 'color_hex' | 'barcode') => 'value="' + e(chosen?.[key]) + '"';
  return heading('WORKSPACE / REGISTER', 'Log a purchase', 'Choose a saved product or create a private product from the registry or by hand.', nav('inventory', 'Back to inventory')) +
    card('Find a product by barcode', 'Match the code locally against both your private products and the public registry.',
      '<form id="barcode" class="inline-form">' + field('Manufacturer barcode', input('barcode', 'placeholder="Type or scan a barcode" required')) +
      '<button class="button secondary">Match barcode</button><button type="button" class="button secondary" data-action="scan">' +
      icon('scan') + ' Scan with camera</button></form><div id="camera" hidden><video autoplay muted playsinline></video><button class="button secondary" data-action="stop-scan">Stop camera</button></div>' +
      '<div id="matches"></div>') +
    card('Product information', 'A registry import is a private snapshot. Edit details below without changing the public catalogue.',
      '<form id="purchase" class="form-grid">' +
      field('Private product', select('product_id', option('', 'Create a new private product') +
        vault.products.map(product => option(product.id, productName(product), chosen?.id)).join(''), 'id="private-product"')) +
      field('Import from registry', select('registry', option('', 'Manual / no registry import') + all.map(({ vendor, product }) =>
        option(encodeURIComponent(vendor.id) + '/' + encodeURIComponent(product.id), productName({ ...product, manufacturer: vendor.name }), reference)).join(''), 'id="registry-product"')) +
      '<div class="wide form-grid" id="new-product"' + (chosen && vault.products.some(item => item.id === chosen.id) ? ' hidden' : '') + '>' +
      field('Manufacturer', input('manufacturer', value('manufacturer') + ' maxlength="100"')) +
      field('Material', input('material', value('material') + ' placeholder="e.g. PLA+" maxlength="100"')) +
      field('Variant', input('variant', value('variant') + ' maxlength="100"')) +
      field('Colour name', input('color', value('color') + ' maxlength="100"')) +
      field('Colour hex', input('color_hex', value('color_hex') + ' placeholder="#C9D68D" pattern="#[a-fA-F0-9]{6}"')) +
      field('Barcode', input('product_barcode', value('barcode') + ' maxlength="100"')) +
      field('Diameter (mm)', quantity('diameter', chosen?.diameter_mm, 'e.g. 1.75')) +
      field('Nominal weight (g)', quantity('nominal', chosen?.nominal_weight_g, 'e.g. 1000')) +
      field('Bed temperature (°C)', input('bed', 'placeholder="e.g. 50–60" value="' + e(chosen?.bed_temperature_c?.join('–')) + '"')) +
      field('Nozzle temperature (°C)', input('nozzle', 'placeholder="e.g. 200–215" value="' + e(chosen?.print_profiles?.[0]?.nozzle_temperature_c?.join('–')) + '"')) +
      field('Print speed (mm/s)', input('speed', 'placeholder="e.g. 50–150" value="' + e(chosen?.print_profiles?.[0]?.speed_mm_s?.join('–')) + '"')) +
      '</div><h3 class="wide">Physical roll details</h3>' +
      field('Purchase date', input('date', 'required type="date" value="' + new Date().toISOString().slice(0, 10) + '"')) +
      field('Packaging', select('packaging', option('spool', 'Complete spool') + option('refill', 'Refill', reference && chosen?.tare_components.length ? 'refill' : undefined))) +
      field('Purchase price', quantity('price')) + field('Currency', input('currency', 'value="EUR" pattern="[A-Za-z]{3}" maxlength="3"')) +
      field('Initial filament (g)', quantity('initial', chosen?.nominal_weight_g, 'Optional if unknown')) +
      componentField('Tare components (one name: weight per line)', chosen?.tare_components) +
      field('Notes', '<textarea name="notes" rows="2" maxlength="500"></textarea>') +
      '<p class="soft wide">AI label extraction is not available. Barcode scanning and product matching stay on this device.</p>' +
      '<button class="button primary">' + icon('add') + ' Save purchased roll</button></form>');
}

export function accountView(username: string) {
  return heading('WORKSPACE / SECURITY', 'Account', 'Signed in as ' + e(username) + '. Private inventory is decrypted only on this device.') +
    '<div class="dashboard-grid">' +
    card('Change password', 'The inventory key is rewrapped and all sessions are revoked. You will need to sign in again.',
      '<form id="password" class="form-grid">' + field('New password', input('password', 'type="password" autocomplete="new-password" required minlength="12"')) +
      field('Repeat new password', input('confirm', 'type="password" autocomplete="new-password" required minlength="12"')) +
      '<button class="button primary">Change password</button></form>') +
    card('Sessions & backup', 'Refresh your encrypted snapshot or revoke any other device’s sessions.',
      '<div class="actions"><button class="button secondary" data-action="refresh">' + icon('refresh') + ' Sync now</button>' +
      '<button class="button secondary" data-action="revoke">Revoke other sessions</button><button class="button secondary" data-action="backup">Download encrypted vault</button></div>') +
    card('Copy to another server', 'Create a new account on a compatible installation and copy this inventory. Nothing is deleted here.',
      '<form id="migrate" class="form-grid">' +
      field('Destination API URL', input('destination', 'type="url" required placeholder="https://example.org/api/v1"')) +
      field('New account username', input('username', 'required minlength="3" maxlength="32"')) +
      field('New account password', input('password', 'type="password" autocomplete="new-password" required minlength="12"')) +
      '<button class="button secondary">Copy inventory</button></form>', 'wide') +
    card('Delete account', 'This permanently removes your inventory and sessions. There is no password recovery or key escrow.',
      '<button class="button danger" data-action="delete">Delete account</button>', 'wide') + '</div>';
}
