import { Api, ApiError } from './api.ts';
import { register } from './auth.ts';
import { addRoll, findBarcodes, productName, recordEvent, registryProducts, snapshotProduct, uuid,
  type EventType, type Product, type Range } from './domain.ts';
import { icon } from './icons.ts';
import { TrackerState } from './state.ts';
import { amount, componentsText, escape as e, field, input, nav, parseComponents } from './ui-helpers.ts';
import { accountView, aceView, analyticsView, catalogue, dashboard, inventoryView, newRoll, rollView } from './views.ts';

const root = document.querySelector<HTMLDivElement>('#app')!;
const api = new Api(document.querySelector<HTMLMetaElement>('meta[name="api-base"]')?.content || '/api/v1');
const state = new TrackerState(api, () => {
  chosenId = reference = selectedRoll = '';
  inventoryFilters = {};
  if (page() !== 'catalogue') location.hash = '#login';
  render();
});
const routes = [
  ['dashboard', 'Overview', 'dashboard'], ['inventory', 'Inventory', 'inventory'], ['ace', 'ACE slots', 'ace'],
  ['analytics', 'Analytics', 'analytics'], ['catalogue', 'Vendor catalogue', 'catalogue'],
] as const;
let selectedSearch = '', reference = '', chosenId = '', analyticsGroup = 'material';
let selectedRoll = '', focusWeigh = false;
let inventoryFilters: Record<string, string> = {};
let registryFailed = false;
let busy = false;
let stream: MediaStream | undefined;
let scanGeneration = 0;
let banner = '';
const parts = () => location.hash.slice(1).split('/');
const page = () => parts()[0] || (state.unlocked ? 'dashboard' : 'login');
const get = (data: FormData, key: string) => data.get(key)?.toString().trim() ?? '';
const decoded = (text?: string) => {
  try { return decodeURIComponent(text ?? ''); } catch { return ''; }
};
const linkClass = (view: string) => 'side-link' + (page() === view || (view === 'inventory' && page() === 'roll') ? ' selected' : '');
const sideLink = (view: string, name: string, glyph: Parameters<typeof icon>[0]) =>
  '<a class="' + linkClass(view) + '" href="#' + view + '"' +
  (linkClass(view).endsWith(' selected') ? ' aria-current="page"' : '') + '>' + icon(glyph) + '<span>' + name + '</span></a>';

function authPage(signUp: boolean) {
  return '<section class="welcome"><div class="welcome-intro"><div class="welcome-content"><span class="welcome-tag">' +
    icon('spool') + ' FILAMENT TRACKER</span><h1>Know what’s<br>on your <em>spool.</em></h1>' +
    '<p>Track individual filament rolls, what’s loaded in your ACE, and how much you have left.</p>' +
    '<div class="welcome-features"><span>' + icon('boxes') + ' Any manufacturer</span><span>' +
    icon('lock') + ' End-to-end encrypted</span></div></div><div class="spool-art" aria-hidden="true"><div><div></div></div></div></div>' +
    '<div class="auth-panel"><p class="eyebrow">PRIVATE WORKSPACE</p><h2>' + (signUp ? 'Create an account' : 'Sign in') + '</h2>' +
    '<p>' + (signUp ? 'No email needed. Save your password somewhere safe — we can’t recover it.' : 'Unlock your inventory on this device.') + '</p>' +
    (!globalThis.isSecureContext ? '<div class="notice error">Open this app over HTTPS or localhost to use client-side encryption.</div>' : '') +
    '<form id="' + (signUp ? 'register' : 'login') + '" class="auth-form">' +
    field('Username', input('username', 'required autocomplete="username" minlength="3" maxlength="32" pattern="[a-zA-Z0-9_.\\-]{3,32}" placeholder="Your username"')) +
    field('Password', input('password', 'required type="password" autocomplete="' + (signUp ? 'new-password" minlength="12"' : 'current-password"') + ' placeholder="Your password"')) +
    '<button class="button primary">' + (signUp ? 'Create account' : 'Sign in') + ' ' + icon('arrow') + '</button></form>' +
    '<p class="auth-switch">' + (signUp ? 'Already have an account? ' + nav('login', 'Sign in', 'text-link') : 'New here? ' + nav('register', 'Create an account', 'text-link')) + '</p>' +
    '<div class="auth-public">' + nav('catalogue', 'Browse the public vendor catalogue ' + icon('arrow'), 'text-link') + '</div></div></section>';
}

function selectedProduct() {
  const unlocked = state.requireUnlocked();
  const existing = unlocked.vault.products.find(product => product.id === chosenId);
  if (existing) return existing;
  const [vendorId, productId] = reference.split('/').map(decoded);
  const result = registryProducts(state.registry).find(({ vendor, product }) => vendor.id === vendorId && product.id === productId);
  return result ? snapshotProduct(result.vendor, result.product) : undefined;
}

function render() {
  stopScan();
  const unlocked = state.unlocked;
  const view = page();
  let content: string;
  if (view === 'catalogue') content = catalogue(state.registry, selectedSearch, !!unlocked, registryFailed);
  else if (!unlocked) content = authPage(view === 'register');
  else {
    const vault = unlocked.vault;
    switch (view) {
      case 'inventory': content = inventoryView(vault, inventoryFilters); break;
      case 'roll': content = rollView(vault, selectedRoll, focusWeigh); break;
      case 'ace': content = aceView(vault, state.registry); break;
      case 'analytics': content = analyticsView(vault, analyticsGroup); break;
      case 'new': content = newRoll(vault, state.registry, reference, selectedProduct()); break;
      case 'account': content = accountView(unlocked.account.username); break;
      default: content = dashboard(vault);
    }
  }
  root.innerHTML = '<a class="skip" href="#main" data-action="skip">Skip to content</a><div class="layout">' +
    '<aside class="sidebar"><a class="brand" href="' + (unlocked ? '#dashboard' : '#login') + '"><span class="brand-icon">' +
    icon('spool') + '</span><span>Filament<span class="brand-sub">TRACKER</span></span></a>' +
    '<div class="nav-wrap"><p class="nav-label">WORKSPACE</p><nav aria-label="Primary">' +
    (unlocked ? routes.map(([route, name, glyph]) => sideLink(route, name, glyph)).join('') :
      sideLink('login', 'Sign in', 'user') + sideLink('catalogue', 'Vendor catalogue', 'catalogue')) + '</nav></div>' +
    '<div class="sidebar-bottom"><div class="private-note">' + icon('lock') + '<div><strong>Private by design</strong><small>End-to-end encrypted</small></div></div>' +
    (unlocked ? sideLink('account', e(unlocked.account.username), 'user') +
      '<button class="side-link" data-action="logout">' + icon('logout') + '<span>Sign out</span></button>' : '') + '</div></aside>' +
    '<main id="main" tabindex="-1"><div class="topbar"><span><i></i> FILAMENT WORKSPACE</span>' +
    (unlocked ? '<button class="top-action" data-action="refresh">' + icon('refresh') + ' <span>Sync inventory</span></button>' :
      nav('catalogue', 'Public catalogue ' + icon('arrow'), 'top-action')) + '</div><div class="page">' +
    '<div id="feedback" role="status"' + (banner ? ' class="notice"' : ' hidden') + '>' + e(banner) + '</div>' +
    content + '</div><footer>Filament Tracker <span>·</span> <a href="https://github.com/JBHoerter/FilamentTracker">Open source</a>' +
    ' <span>·</span> <a href="https://github.com/JBHoerter/FilamentTracker/blob/main/docs/privacy.md">Privacy</a></footer></main></div>';
}

function route() {
  if (page() !== 'new') chosenId = reference = '';
  render();
  banner = '';
}

function openRoll(id: string, weigh = false) {
  selectedRoll = id;
  focusWeigh = weigh;
  if (page() === 'roll') render();
  else location.hash = '#roll';
}

function show(message: string, failure = false) {
  const target = document.querySelector<HTMLElement>('#feedback');
  if (!target) return;
  target.hidden = false;
  target.className = 'notice' + (failure ? ' error' : '');
  target.textContent = message;
  if (failure) target.scrollIntoView({ block: 'nearest' });
}

async function run(work: () => Promise<void>) {
  if (busy) return;
  busy = true;
  root.setAttribute('aria-busy', 'true');
  const feedback = document.querySelector<HTMLElement>('#feedback');
  if (feedback) feedback.hidden = true;
  banner = '';
  try {
    await work();
  } catch (error) {
    if (error instanceof ApiError && error.status === 401 && state.unlocked && error.code === 'unauthorized') state.lock();
    show(error instanceof ApiError && error.code === 'version_conflict' ?
      'Another device saved first. Use Sync inventory, then reapply your change.' :
      (error instanceof Error ? error.message : 'Something went wrong.'), true);
  } finally {
    busy = false;
    root.removeAttribute('aria-busy');
  }
}

function stopScan() {
  scanGeneration++;
  stream?.getTracks().forEach(track => track.stop());
  stream = undefined;
  const camera = document.querySelector<HTMLElement>('#camera');
  if (camera) camera.hidden = true;
}

interface Detector { detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]> }
async function startScan() {
  const BarcodeDetector = (globalThis as typeof globalThis & { BarcodeDetector?: new () => Detector }).BarcodeDetector;
  const camera = document.querySelector<HTMLElement>('#camera');
  const video = camera?.querySelector('video');
  if (!BarcodeDetector || !navigator.mediaDevices?.getUserMedia || !camera || !video) {
    show('Camera barcode scanning is unavailable here. Enter the barcode manually.', true);
    return;
  }
  stopScan();
  const generation = scanGeneration;
  let opened: MediaStream;
  try {
    opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } } });
  } catch {
    if (generation === scanGeneration) show('Could not open the camera. Check permissions or enter the barcode manually.', true);
    return;
  }
  if (generation !== scanGeneration) {
    opened.getTracks().forEach(track => track.stop());
    return;
  }
  stream = opened;
  video.srcObject = stream;
  camera.hidden = false;
  const detector = new BarcodeDetector();
  const tick = async () => {
    if (generation !== scanGeneration) return;
    try {
      const result = video.readyState >= 2 ? (await detector.detect(video))[0] : undefined;
      if (generation !== scanGeneration) return;
      if (result?.rawValue) {
        stopScan();
        const barcode = document.querySelector<HTMLInputElement>('#barcode input');
        if (barcode) barcode.value = result.rawValue;
        matchBarcode(result.rawValue);
        return;
      }
    } catch {
      if (generation === scanGeneration) {
        stopScan();
        show('Could not scan a barcode. Enter the code manually.', true);
      }
      return;
    }
    setTimeout(tick, 180);
  };
  void tick();
}

function matchBarcode(barcode: string) {
  const target = document.querySelector('#matches');
  if (!target) return;
  const matches = findBarcodes(state.registry, state.requireUnlocked().vault.products, barcode);
  const count = matches.private.length + matches.public.length;
  const choices = [
    ...matches.private.map(product => '<button class="button secondary" data-action="choose-private" data-value="' +
      e(product.id) + '">Private: ' + e(productName(product)) + '</button>'),
    ...matches.public.map(({ vendor, product }) => '<button class="button secondary" data-action="choose-registry" data-value="' +
      e(encodeURIComponent(vendor.id) + '/' + encodeURIComponent(product.id)) + '">Registry: ' +
      e(productName({ ...product, manufacturer: vendor.name })) + '</button>'),
  ];
  target.innerHTML = '<p>' + (count > 1 ? 'Multiple matches. Choose the correct product:' : count ?
    'One match found:' : 'No match found. Create a private product below.') + '</p><div class="actions">' + choices.join('') + '</div>';
  if (count === 1) (target.querySelector('button') as HTMLButtonElement | null)?.click();
  if (count === 0 && !chosenId) {
    const field = document.querySelector<HTMLInputElement>('#purchase [name="product_barcode"]');
    if (field) field.value = barcode;
  }
}

function parseRange(value: string): Range | undefined {
  if (!value) return undefined;
  const match = /^(\d+(?:\.\d+)?)\s*[-–]\s*(\d+(?:\.\d+)?)$/.exec(value);
  const min = Number(match?.[1]), max = Number(match?.[2]);
  if (!match || !Number.isFinite(max) || min > max) throw new Error('Enter specification ranges like 50–60, with the smaller value first.');
  return [min, max];
}

async function buy(data: FormData) {
  const existing = state.requireUnlocked().vault.products.find(product => product.id === get(data, 'product_id'));
  const snapshot = selectedProduct();
  let product = existing;
  if (!product) {
    const manufacturer = get(data, 'manufacturer'), material = get(data, 'material');
    if (!manufacturer || !material) throw new Error('Enter a manufacturer and material for the new product.');
    const nozzle = parseRange(get(data, 'nozzle')), speed = parseRange(get(data, 'speed'));
    const tail = snapshot?.print_profiles?.slice(1) ?? [];
    product = {
      id: uuid(), manufacturer, material, registry: snapshot?.registry, variant: get(data, 'variant') || undefined,
      color: get(data, 'color') || undefined, color_hex: get(data, 'color_hex') || undefined,
      barcode: get(data, 'product_barcode') || undefined, diameter_mm: amount(data, 'diameter'), nominal_weight_g: amount(data, 'nominal'),
      bed_temperature_c: parseRange(get(data, 'bed')), tare_components: parseComponents(get(data, 'components')),
      print_profiles: nozzle || speed || tail.length ? [...(nozzle || speed ? [{ nozzle_temperature_c: nozzle, speed_mm_s: speed }] : []), ...tail] : undefined,
    };
  }
  const newProduct: Product = product;
  const price = amount(data, 'price'), currency = get(data, 'currency').toUpperCase();
  if (price !== undefined && !/^[A-Z]{3}$/.test(currency)) throw new Error('Enter a 3-letter currency code.');
  const rollId = uuid();
  await state.update(vault => {
    if (!existing) vault.products.push(newProduct);
    addRoll(vault, {
      id: rollId, product_id: newProduct.id, purchased_on: get(data, 'date'),
      price: price === undefined ? undefined : { amount: price, currency },
      packaging: get(data, 'packaging') === 'refill' ? 'refill' : 'spool',
      initial_g: amount(data, 'initial'), tare_components: parseComponents(get(data, 'components')), notes: get(data, 'notes') || undefined,
    });
  });
  if (state.unlocked) {
    banner = 'Purchase saved.';
    openRoll(rollId);
  }
}

root.addEventListener('submit', event => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;
  event.preventDefault();
  const data = new FormData(form);
  void run(async () => {
    switch (form.id) {
      case 'register':
      case 'login': {
        const username = get(data, 'username'), password = String(data.get('password') ?? '');
        if (form.id === 'register') await register(api, username, password);
        await state.signIn(username, password);
        form.reset();
        if (location.hash === '#dashboard') render();
        else location.hash = '#dashboard';
        break;
      }
      case 'catalogue-search': selectedSearch = get(data, 'q'); render(); break;
      case 'filters': inventoryFilters = { group: inventoryFilters.group, ...Object.fromEntries(data.entries()) } as Record<string, string>; render(); break;
      case 'groups': inventoryFilters.group = get(data, 'group'); render(); break;
      case 'analytics': analyticsGroup = get(data, 'group'); render(); break;
      case 'barcode': matchBarcode(get(data, 'barcode')); break;
      case 'purchase': await buy(data); break;
      case 'spool': {
        const name = get(data, 'name');
        if (!name) throw new Error('Enter a spool name.');
        const components = parseComponents(get(data, 'components'));
        await state.update(vault => vault.spools.push({ id: uuid(), name, components }));
        banner = 'Reusable spool saved.'; render(); break;
      }
      case 'load':
        await state.update(vault => recordEvent(vault, get(data, 'roll_id'), {
          type: 'LOADED', slot: Number(get(data, 'slot')), gross_g: amount(data, 'gross'),
        }));
        banner = 'ACE slot updated.'; render(); break;
      case 'event': {
        const type = get(data, 'type') as EventType;
        const spoolId = get(data, 'spool_id') || undefined;
        await state.update(vault => {
          const spool = vault.spools.find(item => item.id === spoolId);
          recordEvent(vault, form.dataset.id!, { type, slot: Number(get(data, 'slot')) || undefined,
            gross_g: amount(data, 'gross'), notes: get(data, 'notes') || undefined,
            tare_components: type === 'SPOOL_CHANGED' ? [...parseComponents(get(data, 'components')), ...(spool?.components ?? [])] : undefined,
            reusable_spool_id: type === 'SPOOL_CHANGED' ? spoolId : undefined });
        });
        banner = 'Event recorded.'; render(); break;
      }
      case 'password': {
        const password = String(data.get('password') ?? '');
        if (password !== data.get('confirm')) throw new Error('The passwords do not match.');
        await state.rotate(password);
        banner = 'Password changed. Sign in with your new password.'; render(); break;
      }
      case 'migrate': {
        const destination = new URL(get(data, 'destination'));
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(destination.hostname);
        if ((destination.protocol !== 'https:' && !(destination.protocol === 'http:' && local)) ||
            destination.username || destination.password || destination.search || destination.hash ||
            !destination.pathname.replace(/\/$/, '').endsWith('/api/v1')) {
          throw new Error('Enter a secure destination URL ending in /api/v1.');
        }
        await state.reload();
        await register(new Api(destination.toString()), get(data, 'username'), String(data.get('password') ?? ''),
          state.requireUnlocked().vault);
        form.reset();
        show('Inventory copied. You can now sign in at the destination.');
        break;
      }
    }
  });
});

root.addEventListener('change', event => {
  const target = event.target;
  if (!(target instanceof HTMLSelectElement) || busy) return;
  if (target.id === 'private-product') {
    chosenId = target.value; reference = ''; render();
  } else if (target.id === 'registry-product') {
    reference = target.value; chosenId = ''; render();
  } else if (target.form?.id === 'event' && target.name === 'type') {
    const options = target.form.querySelector<HTMLElement>('.spool-options');
    if (options) options.hidden = target.value !== 'SPOOL_CHANGED';
  } else if (target.form?.id === 'spool' && target.name === 'spool_template' && target.value) {
    const [vendorId, spoolId] = target.value.split('/').map(decoded);
    const template = state.registry.vendors.find(vendor => vendor.id === vendorId)?.spool_types?.find(spool => spool.id === spoolId);
    const name = target.form.querySelector<HTMLInputElement>('[name="name"]');
    const components = target.form.querySelector<HTMLTextAreaElement>('[name="components"]');
    if (template && name && !name.value) name.value = template.name ?? template.id;
    if (template && components) components.value = componentsText(template.components ?? []);
  }
});

async function loadRegistry() {
  try { await state.loadRegistry(); registryFailed = false; }
  catch { registryFailed = true; }
  if (page() === 'catalogue') render();
}

root.addEventListener('click', event => {
  const button = (event.target as Element).closest<HTMLElement>('[data-action]');
  if (!button) return;
  event.preventDefault();
  const action = button.dataset.action;
  if (action === 'open-roll') {
    openRoll(button.dataset.value!, button.dataset.weigh === 'true');
    return;
  }
  if (action === 'use-registry') {
    reference = button.dataset.value!;
    chosenId = '';
    location.hash = '#new';
    return;
  }
  if (action === 'choose-private' || action === 'choose-registry') {
    chosenId = action === 'choose-private' ? button.dataset.value! : '';
    reference = action === 'choose-registry' ? button.dataset.value! : '';
    render();
    show('Product selected. Verify the details before saving.');
    return;
  }
  if (action === 'skip') { document.querySelector<HTMLElement>('main')?.focus(); return; }
  if (action === 'stop-scan') { stopScan(); return; }
  void run(async () => {
    switch (action) {
      case 'scan': await startScan(); break;
      case 'registry': await loadRegistry(); break;
      case 'logout': await state.logout(); break;
      case 'refresh': await state.reload(); banner = 'Inventory is up to date.'; render(); break;
      case 'revoke': await api.revokeOthers(state.requireUnlocked().session.token); show('Other sessions revoked.'); break;
      case 'delete':
        if (window.confirm('Permanently delete your account and all inventory? This cannot be undone.')) await state.removeAccount();
        break;
      case 'backup': {
        const { session, account } = state.requireUnlocked();
        const vault = await api.getVault(session.token);
        const url = URL.createObjectURL(new Blob([JSON.stringify({ id: account.id, ...vault }, null, 2)], { type: 'application/json' }));
        const link = document.createElement('a');
        link.href = url; link.download = 'filament-vault.encrypted.json'; link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        show('Encrypted vault downloaded.');
        break;
      }
    }
  });
});

window.addEventListener('hashchange', route);
window.addEventListener('pagehide', stopScan);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopScan();
  if (state.unlocked && Date.now() >= state.unlocked.session.expires_at * 1000) state.lock();
});
route();
void loadRegistry();
