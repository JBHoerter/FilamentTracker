import * as opaque from '@serenity-kit/opaque';
import { Api, type Account, type Session } from './api.ts';
import { decryptVault, encryptVault, newDek, unwrapDek, wrapDek } from './crypto.ts';
import { emptyVault, type Vault } from './domain.ts';
import { decodeVault, encodeVault } from './serialization.ts';

export interface Credentials {
  account: Account;
  session: Session;
  dek: ReturnType<typeof newDek>;
  version: number;
  keyVersion: number;
  vault: Vault;
}

const keyStretching = 'memory-constrained' as const;

function checkNewPassword(password: string) {
  if (password.length < 12) throw new Error('Use at least 12 characters for your password.');
}

export async function register(api: Api, username: string, password: string, vault = emptyVault()) {
  checkNewPassword(password);
  await opaque.ready;
  const start = opaque.client.startRegistration({ password });
  const server = await api.registerStart(username, start.registrationRequest);
  const finish = opaque.client.finishRegistration({
    password, clientRegistrationState: start.clientRegistrationState, registrationResponse: server.response, keyStretching,
  });
  const dek = newDek();
  try {
    const [wrapped, encrypted] = await Promise.all([
      wrapDek(finish.exportKey, server.id, 1, dek), encryptVault(dek, server.id, 1, encodeVault(vault)),
    ]);
    await api.registerFinish(server.challenge, finish.registrationRecord, wrapped, encrypted);
  } finally {
    dek.fill(0);
  }
}

export async function login(api: Api, username: string, password: string): Promise<Credentials> {
  await opaque.ready;
  const start = opaque.client.startLogin({ password });
  const server = await api.loginStart(username, start.startLoginRequest);
  const finish = opaque.client.finishLogin({
    password, clientLoginState: start.clientLoginState, loginResponse: server.response, keyStretching,
  });
  if (!finish) throw new Error('Incorrect username or password.');
  const session = await api.loginFinish(server.challenge, finish.finishLoginRequest);
  let dek: Credentials['dek'] | undefined;
  try {
    const [account, encrypted] = await Promise.all([api.account(session.token), api.getVault(session.token)]);
    dek = await unwrapDek(finish.exportKey, account.id, encrypted.key_version, encrypted.wrapped_dek);
    const vault = await readVault(dek, account.id, encrypted.version, encrypted.vault);
    return { account, session, dek, version: encrypted.version, keyVersion: encrypted.key_version, vault };
  } catch (error) {
    dek?.fill(0);
    await api.logout(session.token).catch(() => undefined);
    throw error;
  }
}

const readVault = async (dek: Credentials['dek'], id: string, version: number, envelope: Parameters<typeof decryptVault>[3]) => {
  const plaintext = await decryptVault(dek, id, version, envelope);
  try {
    return decodeVault(plaintext);
  } finally {
    plaintext.fill(0);
  }
};

export async function refresh(api: Api, unlocked: Credentials) {
  const encrypted = await api.getVault(unlocked.session.token);
  if (encrypted.version < unlocked.version || encrypted.key_version !== unlocked.keyVersion) {
    throw new Error('Unexpected vault version. Sign in again to continue.');
  }
  const vault = await readVault(unlocked.dek, unlocked.account.id, encrypted.version, encrypted.vault);
  return { vault, version: encrypted.version };
}

export async function save(api: Api, unlocked: Credentials, vault: Vault) {
  const version = unlocked.version + 1;
  const plaintext = encodeVault(vault);
  try {
    const encrypted = await encryptVault(unlocked.dek, unlocked.account.id, version, plaintext);
    await api.putVault(unlocked.session.token, version, encrypted);
    return version;
  } finally {
    plaintext.fill(0);
  }
}

export async function changePassword(api: Api, unlocked: Credentials, password: string) {
  checkNewPassword(password);
  await opaque.ready;
  const start = opaque.client.startRegistration({ password });
  const server = await api.passwordStart(unlocked.session.token, start.registrationRequest);
  const finish = opaque.client.finishRegistration({
    password, clientRegistrationState: start.clientRegistrationState, registrationResponse: server.response, keyStretching,
  });
  const version = unlocked.keyVersion + 1;
  const wrapped = await wrapDek(finish.exportKey, unlocked.account.id, version, unlocked.dek);
  await api.passwordFinish(unlocked.session.token, server.challenge, finish.registrationRecord, version, wrapped);
}
