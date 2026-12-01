import type { Envelope } from './api.ts';

const utf8 = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;
type Purpose = 'vault' | 'dek';

export function encode64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decode64(text: string): Bytes {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('Invalid base64url data');
  const result = Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  if (encode64(result) !== text) throw new Error('Non-canonical base64url data');
  return result;
}

export function newDek(): Bytes {
  return crypto.getRandomValues(new Uint8Array(32));
}

async function deriveKek(exportKey: string): Promise<CryptoKey> {
  const raw = decode64(exportKey);
  if (raw.length !== 64) throw new Error('Invalid OPAQUE export key');
  try {
    const key = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
    return await crypto.subtle.deriveKey({
      name: 'HKDF', hash: 'SHA-256',
      salt: utf8.encode('Filament Tracker KEK salt v1'), info: utf8.encode('Filament Tracker DEK wrapping v1'),
    }, key, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  } finally {
    raw.fill(0);
  }
}

function aad(purpose: Purpose, id: string, version: number): Bytes {
  if (!/^[A-Za-z0-9_-]{43}$/.test(id) || !Number.isSafeInteger(version) || version < 1) {
    throw new Error('Invalid encryption context');
  }
  return utf8.encode('filamenttracker:' + purpose + ':' + id + ':' + version + ':1');
}

async function encrypt(key: CryptoKey, purpose: Purpose, id: string, version: number, contents: Bytes): Promise<Envelope> {
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad(purpose, id, version), tagLength: 128 }, key, contents);
  return { format_version: 1, nonce: encode64(nonce), ciphertext: encode64(new Uint8Array(ciphertext)) };
}

async function decrypt(key: CryptoKey, purpose: Purpose, id: string, version: number, envelope: Envelope): Promise<Bytes> {
  if (envelope.format_version !== 1) throw new Error('Unsupported encryption format');
  const nonce = decode64(envelope.nonce);
  if (nonce.length !== 12) throw new Error('Invalid nonce');
  const contents = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad(purpose, id, version), tagLength: 128 }, key, decode64(envelope.ciphertext));
  return new Uint8Array(contents);
}

function dataKey(dek: Bytes) {
  if (dek.length !== 32) throw new Error('Invalid data encryption key');
  return crypto.subtle.importKey('raw', dek, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function wrapDek(exportKey: string, id: string, keyVersion: number, dek: Bytes) {
  return encrypt(await deriveKek(exportKey), 'dek', id, keyVersion, dek);
}

export async function unwrapDek(exportKey: string, id: string, keyVersion: number, envelope: Envelope) {
  const dek = await decrypt(await deriveKek(exportKey), 'dek', id, keyVersion, envelope);
  if (dek.length !== 32) throw new Error('Invalid data encryption key');
  return dek;
}

export async function encryptVault(dek: Bytes, id: string, version: number, plaintext: Bytes) {
  return encrypt(await dataKey(dek), 'vault', id, version, plaintext);
}

export async function decryptVault(dek: Bytes, id: string, version: number, envelope: Envelope) {
  return decrypt(await dataKey(dek), 'vault', id, version, envelope);
}
