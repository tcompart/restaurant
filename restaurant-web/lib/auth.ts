import {InvalidFormDataError} from "./form-data.ts";

export type AuthUser = {id: string; name: string; roles: string[]};
export type ManagedUser = {id: string; name: string; email: string; roles: string[]};
export type AuthResult = {token: string; user: AuthUser};
export type TwoFactorMethod = "sms" | "totp" | "backup";
export type TwoFactorChallenge = {twoFactorRequired: true; challengeToken: string; methods: TwoFactorMethod[]};
export type LoginResponse = AuthResult | TwoFactorChallenge;
export type PasswordResetResult = {twoFactorRequired: false} | TwoFactorChallenge;
export type TwoFactorStatus = {
  phoneVerified: boolean;
  totpEnabled: boolean;
  smsEnabled: boolean;
  twoFactorEnabled: boolean;
  backupCodesRemaining: number;
};
export type PhoneVerificationResult = {user: AuthUser; phoneVerified: true; backupCodes?: string[]};
export type TotpSetup = {secret: string; otpauthUri: string};

const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ??
  (process.env.NODE_ENV === "development" ? "http://localhost:8080" : "");

export class AuthRequestError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(status: number, retryAfterSeconds?: number) {
    super(`Authentifizierungsanfrage fehlgeschlagen (${status})`);
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isUser(value: unknown): value is AuthUser {
  return isRecord(value) && typeof value.id === "string" &&
    typeof value.name === "string" && Array.isArray(value.roles) &&
    value.roles.every(role => typeof role === "string");
}

function isManagedUser(value: unknown): value is ManagedUser {
  return isUser(value) && typeof (value as Record<string, unknown>).email === "string";
}

function invalidResponse(): Error {
  return new Error("Ungültige Antwort vom Authentifizierungsdienst.");
}

function retryAfterSeconds(response: Response): number | undefined {
  const value = response.headers.get("Retry-After");
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, Math.ceil((date - Date.now()) / 1000));
  return undefined;
}

async function request(path: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(`${apiBase}${path}`, {...init, cache: "no-store"});
  if (!response.ok) throw new AuthRequestError(response.status, retryAfterSeconds(response));
  if (response.status === 204) return undefined;
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

function jsonPost(body: unknown, token?: string): RequestInit {
  return {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? {Authorization: `Bearer ${token}`} : {})
    },
    body: JSON.stringify(body)
  };
}

function authResult(value: unknown): AuthResult {
  if (!isRecord(value) || typeof value.token !== "string" || !value.token || !isUser(value.user)) {
    throw invalidResponse();
  }
  return {token: value.token, user: value.user};
}

function isTwoFactorMethod(value: unknown): value is TwoFactorMethod {
  return value === "sms" || value === "totp" || value === "backup";
}

export function isTwoFactorChallenge(value: unknown): value is TwoFactorChallenge {
  return isRecord(value) && value.twoFactorRequired === true;
}

function twoFactorChallenge(value: unknown): TwoFactorChallenge {
  if (!isRecord(value) || value.twoFactorRequired !== true ||
      typeof value.challengeToken !== "string" || !value.challengeToken ||
      !Array.isArray(value.methods) || value.methods.length === 0 ||
      !value.methods.every(isTwoFactorMethod)) {
    throw invalidResponse();
  }
  return {twoFactorRequired: true, challengeToken: value.challengeToken, methods: value.methods};
}

function backupCodes(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every(code => typeof code === "string")) throw invalidResponse();
  return value;
}

function requiredBackupCodes(value: unknown): string[] {
  const codes = backupCodes(value);
  if (!codes) throw invalidResponse();
  return codes;
}

export async function register(name: string, email: string): Promise<void> {
  const result = await request("/auth/register", jsonPost({name, email}));
  if (!isRecord(result) || !isRecord(result.user) || typeof result.user.id !== "string") {
    throw invalidResponse();
  }
}

export async function completeRegistration(verificationToken: string, phone: string, password: string): Promise<AuthResult> {
  return authResult(await request("/auth/verify", jsonPost({verificationToken, phone, password})));
}

export async function login(email: string, password: string): Promise<LoginResponse> {
  const result = await request("/auth/login", jsonPost({email, password}));
  return isTwoFactorChallenge(result) ? twoFactorChallenge(result) : authResult(result);
}

export async function requestLoginSmsCode(challengeToken: string): Promise<void> {
  await request("/auth/login/2fa/sms", jsonPost({challengeToken}));
}

export async function completeLoginTwoFactor(
  challengeToken: string,
  code: string,
  method?: TwoFactorMethod
): Promise<AuthResult> {
  return authResult(await request("/auth/login/2fa", jsonPost({
    challengeToken, code, ...(method ? {method} : {})
  })));
}

export async function requestPasswordReset(email: string): Promise<void> {
  await request("/auth/password-reset", jsonPost({email}));
}

export async function resetPassword(resetToken: string, password: string): Promise<PasswordResetResult> {
  const result = await request("/auth/password-reset/confirm", jsonPost({resetToken, password}));
  if (result === undefined) return {twoFactorRequired: false};
  return twoFactorChallenge(result);
}

export async function requestPasswordResetSmsCode(challengeToken: string, resetToken: string): Promise<void> {
  await request("/auth/password-reset/2fa/sms", jsonPost({challengeToken, resetToken}));
}

export async function resetPasswordWithTwoFactor(
  challengeToken: string,
  resetToken: string,
  password: string,
  code: string,
  method?: TwoFactorMethod
): Promise<void> {
  const result = await request("/auth/password-reset/confirm/2fa", jsonPost({
    challengeToken, resetToken, password, code, ...(method ? {method} : {})
  }));
  if (result !== undefined) throw invalidResponse();
}

export async function verifySession(token: string): Promise<AuthUser> {
  const result = await request("/auth/verify", {
    method: "GET",
    headers: {Authorization: `Bearer ${token}`}
  });
  if (!isRecord(result) || !isUser(result.user)) {
    throw invalidResponse();
  }
  return result.user;
}

export async function requestPhoneVerification(token: string): Promise<void> {
  await request("/auth/phone/verification", jsonPost({}, token));
}

export async function confirmPhoneVerification(token: string, code: string): Promise<PhoneVerificationResult> {
  const result = await request("/auth/phone/verification/confirm", jsonPost({code}, token));
  if (!isRecord(result) || !isUser(result.user) || result.phoneVerified !== true) throw invalidResponse();
  const codes = backupCodes(result.backupCodes);
  return {user: result.user, phoneVerified: true, ...(codes ? {backupCodes: codes} : {})};
}

export async function getTwoFactorStatus(token: string): Promise<TwoFactorStatus> {
  const result = await request("/auth/2fa", {
    method: "GET",
    headers: {Authorization: `Bearer ${token}`}
  });
  if (!isRecord(result) ||
      typeof result.phoneVerified !== "boolean" || typeof result.totpEnabled !== "boolean" ||
      typeof result.smsEnabled !== "boolean" || typeof result.twoFactorEnabled !== "boolean" ||
      typeof result.backupCodesRemaining !== "number") {
    throw invalidResponse();
  }
  return {
    phoneVerified: result.phoneVerified,
    totpEnabled: result.totpEnabled,
    smsEnabled: result.smsEnabled,
    twoFactorEnabled: result.twoFactorEnabled,
    backupCodesRemaining: result.backupCodesRemaining
  };
}

export async function startTotpSetup(token: string): Promise<TotpSetup> {
  const result = await request("/auth/2fa/totp/setup", jsonPost({}, token));
  if (!isRecord(result) || typeof result.secret !== "string" || !result.secret ||
      typeof result.otpauthUri !== "string" || !result.otpauthUri) {
    throw invalidResponse();
  }
  return {secret: result.secret, otpauthUri: result.otpauthUri};
}

export async function confirmTotpSetup(token: string, code: string): Promise<string[] | undefined> {
  const result = await request("/auth/2fa/totp/confirm", jsonPost({code}, token));
  if (!isRecord(result)) throw invalidResponse();
  return backupCodes(result.backupCodes);
}

export async function requestTwoFactorSmsCode(token: string): Promise<void> {
  await request("/auth/2fa/sms/code", jsonPost({}, token));
}

export async function disableTotp(
  token: string,
  password: string,
  code: string,
  method?: TwoFactorMethod
): Promise<void> {
  await request("/auth/2fa", {
    method: "DELETE",
    headers: {"Content-Type": "application/json", Authorization: `Bearer ${token}`},
    body: JSON.stringify({password, code, ...(method ? {method} : {})})
  });
}

export async function regenerateBackupCodes(
  token: string,
  password: string,
  code: string,
  method?: TwoFactorMethod
): Promise<string[]> {
  const result = await request("/auth/2fa/backup-codes", jsonPost({
    password, code, ...(method ? {method} : {})
  }, token));
  if (!isRecord(result)) throw invalidResponse();
  return requiredBackupCodes(result.backupCodes);
}

export async function registerInitialAdmin(setupToken: string, name: string, email: string): Promise<void> {
  const result = await request("/auth/admin/setup/register", jsonPost({setupToken, name, email}));
  if (!isRecord(result) || !isRecord(result.user) || typeof result.user.id !== "string") {
    throw invalidResponse();
  }
}

export async function promoteInitialAdmin(setupToken: string, email: string, password: string): Promise<AuthResult> {
  return authResult(await request("/auth/admin/setup/promote", jsonPost({setupToken, email, password})));
}

export async function listUsers(token: string): Promise<ManagedUser[]> {
  const result = await request("/admin/users", {
    method: "GET",
    headers: {Authorization: `Bearer ${token}`}
  });
  if (!isRecord(result) || !Array.isArray(result.users) || !result.users.every(isManagedUser)) {
    throw invalidResponse();
  }
  return result.users;
}

export async function updateUserRoles(token: string, userId: string, roles: string[]): Promise<ManagedUser> {
  const result = await request(`/admin/users/${encodeURIComponent(userId)}/roles`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({roles})
  });
  if (!isRecord(result) || !isManagedUser(result.user)) {
    throw invalidResponse();
  }
  return result.user;
}

export function errorMessage(error: unknown): string {
  if (error instanceof InvalidFormDataError) return error.message;
  if (error instanceof AuthRequestError) {
    switch (error.status) {
      case 400: return "Bitte überprüfe deine Angaben.";
      case 401: return "Die Zugangsdaten oder der Bestätigungscode sind ungültig oder abgelaufen.";
      case 403: return "Du hast keine Berechtigung für diese Aktion.";
      case 409: return "Für diese Kontaktdaten besteht bereits ein Konto.";
      case 429: return "Zu viele Anfragen. Bitte warte einen Moment und versuche es erneut.";
      case 503: return "Die Registrierung ist derzeit nicht verfügbar.";
    }
  }
  return "Der Authentifizierungsdienst ist nicht erreichbar oder hat eine ungültige Antwort gesendet.";
}
