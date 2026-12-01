import { type Component, type ProductSpecs, type RollStatus } from './domain.ts';
import { icon } from './icons.ts';

export const escape = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const num = (value: number, digits = 1) => new Intl.NumberFormat(undefined, { maximumFractionDigits: digits }).format(value);
export const grams = (value?: number) => value === undefined ? 'Unknown' : num(value) + ' g';
export const humanDate = (value: string) => new Date(value.length === 10 ? value + 'T00:00:00' : value).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
export const humanEvent = (type: string) => type.replaceAll('_', ' ').toLowerCase();
export const duration = (value: number) => value >= 86_400_000 ? num(value / 86_400_000) + ' d' :
  value >= 3_600_000 ? num(value / 3_600_000) + ' h' : Math.max(0, Math.round(value / 60_000)) + ' min';
export const label = (value: string) => value[0].toUpperCase() + value.slice(1);
export const pill = (status: RollStatus) => '<span class="pill status-' + status + '">' + label(status) + '</span>';
export const swatch = (value?: string) => '<span class="swatch" style="--swatch:' +
  (/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : '#ceceb9') + '"></span>';
export const field = (name: string, value: string) => '<label><span>' + name + '</span>' + value + '</label>';
export const input = (name: string, options = '') => '<input name="' + name + '" ' + options + '>';
export const option = (value: string, name: string, selected?: string) =>
  '<option value="' + escape(value) + '"' + (selected === value ? ' selected' : '') + '>' + escape(name) + '</option>';
export const select = (name: string, options: string, attrs = '') => '<select name="' + name + '" ' + attrs + '>' + options + '</select>';
export const heading = (kicker: string, title: string, subtitle: string, actions = '') =>
  '<header class="page-heading"><div><p class="eyebrow">' + kicker + '</p><h1>' + title +
  '</h1><p class="lede">' + subtitle + '</p></div>' + (actions ? '<div class="heading-actions">' + actions + '</div>' : '') + '</header>';
export const empty = (title: string, caption: string, actions = '') =>
  '<div class="empty"><span class="empty-icon">' + icon('spool') + '</span><h3>' + title +
  '</h3><p>' + caption + '</p>' + actions + '</div>';
export const nav = (view: string, caption: string, classes = 'button secondary') =>
  '<a class="' + classes + '" href="#' + view + '">' + caption + '</a>';
export const card = (title: string, subtitle: string, content: string, classes = '') =>
  '<section class="card ' + classes + '"><header class="card-heading"><h2>' + title + '</h2>' +
  (subtitle ? '<p>' + subtitle + '</p>' : '') + '</header>' + content + '</section>';
export const componentsText = (items: Component[]) => items.map(item => item.name + ': ' + item.weight_g).join('\n');
export function parseComponents(text: string): Component[] {
  return text.split('\n').filter(line => line.trim()).map(line => {
    const match = /^(.+):\s*(\d+(?:\.\d+)?)\s*$/.exec(line);
    if (!match || !match[1].trim() || !Number.isFinite(Number(match[2]))) throw new Error('Use one tare component per line, e.g. Plastic spool: 187');
    return { name: match[1].trim(), weight_g: Number(match[2]) };
  });
}
export const componentField = (name: string, items: Component[] = []) =>
  field(name, '<textarea name="components" rows="2" placeholder="Plastic spool: 187">' + escape(componentsText(items)) + '</textarea>');
export const quantity = (name: string, value?: number, placeholder = '') => input(name,
  'type="number" min="0" step="any" placeholder="' + escape(placeholder) + '" value="' + (value ?? '') + '"');
export const amount = (data: FormData, name: string) => {
  const value = data.get(name)?.toString().trim();
  if (!value) return undefined;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error('Enter a non-negative number.');
  return number;
};
export function specs(product: ProductSpecs) {
  const fields: [string, string | undefined][] = [
    ['Material', product.material], ['Variant', product.variant], ['Colour', product.color], ['Barcode', product.barcode],
    ['Diameter', product.diameter_mm === undefined ? undefined : product.diameter_mm + ' mm'],
    ['Net weight', product.nominal_weight_g === undefined ? undefined : grams(product.nominal_weight_g)],
    ['Bed', product.bed_temperature_c?.join('–') && product.bed_temperature_c.join('–') + ' °C'],
    ['Profiles', product.print_profiles?.map(profile => [
      profile.nozzle_temperature_c?.join('–') && profile.nozzle_temperature_c.join('–') + ' °C',
      profile.speed_mm_s?.join('–') && profile.speed_mm_s.join('–') + ' mm/s',
    ].filter(Boolean).join(' at ')).filter(Boolean).join('; ')],
  ];
  return '<dl class="facts">' + fields.filter(([, value]) => value).map(([key, value]) =>
    '<div><dt>' + key + '</dt><dd>' + escape(value) + '</dd></div>').join('') + '</dl>';
}
