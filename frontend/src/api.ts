export interface Envelope {
  format_version: 1;
  nonce: string;
  ciphertext: string;
}

export interface VaultResponse {
  version: number;
  key_version: number;
  wrapped_dek: Envelope;
  vault: Envelope;
}

export interface Session {
  token: string;
  expires_at: number;
}

export interface Account {
  id: string;
  username: string;
}

interface Challenge {
  challenge: string;
  response: string;
}

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export class Api {
  constructor(private readonly base = '/api/v1') {}

  private async request<T>(path: string, method: string, token?: string, body?: unknown, version?: number): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = 'Bearer ' + token;
    if (version !== undefined) headers['If-Match'] = '"' + version + '"';
    const response = await fetch(this.base.replace(/\/$/, '') + path, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body), cache: 'no-store',
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => null);
      throw new ApiError(response.status, failure?.error?.code ?? 'request_failed',
        failure?.error?.message ?? 'Request failed (' + response.status + ')');
    }
    if (response.status === 204 || response.status === 201) return undefined as T;
    return response.json() as Promise<T>;
  }

  vendors<T>() { return this.request<T>('/vendors', 'GET'); }
  account(token: string) { return this.request<Account>('/account', 'GET', token); }
  registerStart(username: string, request: string) {
    return this.request<Challenge & { id: string }>('/auth/register/start', 'POST', undefined, { username, request });
  }
  registerFinish(challenge: string, record: string, wrapped_dek: Envelope, vault: Envelope) {
    return this.request<void>('/auth/register/finish', 'POST', undefined, { challenge, record, wrapped_dek, vault });
  }
  loginStart(username: string, request: string) {
    return this.request<Challenge>('/auth/login/start', 'POST', undefined, { username, request });
  }
  loginFinish(challenge: string, finalization: string) {
    return this.request<Session>('/auth/login/finish', 'POST', undefined, { challenge, finalization });
  }
  getVault(token: string) { return this.request<VaultResponse>('/vault', 'GET', token); }
  putVault(token: string, version: number, vault: Envelope) {
    return this.request<{ version: number }>('/vault', 'PUT', token, { version, vault }, version - 1);
  }
  passwordStart(token: string, request: string) {
    return this.request<Challenge>('/account/password/start', 'POST', token, { request });
  }
  passwordFinish(token: string, challenge: string, record: string, key_version: number, wrapped_dek: Envelope) {
    return this.request<void>('/account/password/finish', 'POST', token, { challenge, record, key_version, wrapped_dek });
  }
  logout(token: string) { return this.request<void>('/auth/logout', 'POST', token); }
  revokeOthers(token: string) { return this.request<void>('/auth/sessions/revoke', 'POST', token); }
  deleteAccount(token: string) { return this.request<void>('/account', 'DELETE', token); }
}
