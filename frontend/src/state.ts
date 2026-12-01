import { Api, ApiError } from './api.ts';
import * as auth from './auth.ts';
import type { Registry, Vault } from './domain.ts';

export class TrackerState {
  unlocked?: auth.Credentials;
  registry: Registry = { schema_version: 1, vendors: [] };
  private timer?: ReturnType<typeof setTimeout>;

  constructor(readonly api: Api, private readonly onLock: () => void) {}

  async loadRegistry() {
    this.registry = await this.api.vendors<Registry>();
  }

  async signIn(username: string, password: string) {
    const unlocked = await auth.login(this.api, username, password);
    this.unlocked = unlocked;
    const expire = () => {
      if (this.unlocked !== unlocked) return;
      const remaining = unlocked.session.expires_at * 1000 - Date.now();
      if (remaining <= 0) this.lock();
      else this.timer = setTimeout(expire, Math.min(remaining, 2_147_483_647));
    };
    expire();
  }

  lock() {
    if (this.timer) clearTimeout(this.timer);
    if (!this.unlocked) return;
    this.unlocked.dek.fill(0);
    this.unlocked = undefined;
    this.onLock();
  }

  async logout() {
    const token = this.unlocked?.session.token;
    this.lock();
    if (token) await this.api.logout(token);
  }

  async update(mutate: (vault: Vault) => void) {
    const unlocked = this.requireUnlocked();
    const proposed = structuredClone(unlocked.vault);
    mutate(proposed);
    unlocked.version = await auth.save(this.api, unlocked, proposed);
    if (this.unlocked === unlocked) unlocked.vault = proposed;
  }

  async reload() {
    const unlocked = this.requireUnlocked();
    const latest = await auth.refresh(this.api, unlocked);
    if (this.unlocked === unlocked) Object.assign(unlocked, latest);
  }

  async rotate(password: string) {
    await auth.changePassword(this.api, this.requireUnlocked(), password);
    this.lock();
  }

  async removeAccount() {
    await this.api.deleteAccount(this.requireUnlocked().session.token);
    this.lock();
  }

  requireUnlocked() {
    if (!this.unlocked) throw new ApiError(401, 'unauthorized', 'Sign in to continue.');
    return this.unlocked;
  }
}
