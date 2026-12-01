import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { decode64, decryptVault, encode64, encryptVault, unwrapDek, wrapDek } from '../frontend/src/crypto.ts';

const vector = JSON.parse(await readFile(new URL('../docs/cryptography/vectors.json', import.meta.url), 'utf8'));

test('independent AES-GCM / HKDF vectors and authenticated context', async () => {
  const dek = await unwrapDek(vector.export_key, vector.account_id, vector.wrapping.version, vector.wrapping.envelope);
  assert.equal(encode64(dek), vector.dek);
  const bytes = await decryptVault(dek, vector.account_id, vector.vault.version, vector.vault.envelope);
  assert.equal(new TextDecoder().decode(bytes), vector.vault_plaintext);
  await assert.rejects(unwrapDek(vector.export_key, vector.account_id, 3, vector.wrapping.envelope));
  await assert.rejects(decryptVault(dek, 'z' + vector.account_id.slice(1), vector.vault.version, vector.vault.envelope));
  await assert.rejects(decryptVault(dek, vector.account_id, 8, vector.vault.envelope));
  const modified = decode64(vector.vault.envelope.ciphertext);
  modified[0] ^= 1;
  await assert.rejects(decryptVault(dek, vector.account_id, vector.vault.version,
    { ...vector.vault.envelope, ciphertext: encode64(modified) }));

  const wrapped = await wrapDek(vector.export_key, vector.account_id, 2, dek);
  assert.notEqual(wrapped.nonce, vector.wrapping.envelope.nonce);
  assert.deepEqual(await unwrapDek(vector.export_key, vector.account_id, 2, wrapped), dek);
  const encrypted = await encryptVault(dek, vector.account_id, 7, bytes);
  assert.notEqual(encrypted.nonce, vector.vault.envelope.nonce);
  assert.deepEqual(await decryptVault(dek, vector.account_id, 7, encrypted), bytes);
});
