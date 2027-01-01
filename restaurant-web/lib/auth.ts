import {InvalidFormDataError} from "./form-data.ts";

export type AuthUser = {id: string; name: string; roles: string[]};
export type ManagedUser = {id: string; name: string; email: string; roles: string[]};
export type AuthResult = {token: string; user: AuthUser};

const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ??
  (process.env.NODE_ENV === "development" ? "http://localhost:8080" : "");

export class AuthRequestError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Authentifizierungsanfrage fehlgeschlagen (${status})`);
    this.status = status;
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

async function request(path: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(`${apiBase}${path}`, {...init, cache: "no-store"});
  if (!response.ok) throw new AuthRequestError(response.status);
  if (response.status === 204) return undefined;
  return response.json();
}

function authResult(value: unknown): AuthResult {
  if (!isRecord(value) || typeof value.token !== "string" || !value.token || !isUser(value.user)) {
    throw new Error("Ungültige Antwort vom Authentifizierungsdienst.");
  }
  return {token: value.token, user: value.user};
}

export async function register(name: string, email: string): Promise<void> {
  const result = await request("/auth/register", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({name, email})
  });
  if (!isRecord(result) || !isRecord(result.user) || typeof result.user.id !== "string") {
    throw new Error("Ungültige Antwort vom Authentifizierungsdienst.");
  }
}

export async function completeRegistration(verificationToken: string, phone: string, password: string): Promise<AuthResult> {
  return authResult(await request("/auth/verify", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({verificationToken, phone, password})
  }));
}

export async function login(email: string, password: string): Promise<AuthResult> {
  return authResult(await request("/auth/login", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({email, password})
  }));
}

export async function requestPasswordReset(email: string): Promise<void> {
  await request("/auth/password-reset", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({email})
  });
}

export async function resetPassword(resetToken: string, password: string): Promise<void> {
  await request("/auth/password-reset/confirm", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({resetToken, password})
  });
}

export async function verifySession(token: string): Promise<AuthUser> {
  const result = await request("/auth/verify", {
    method: "GET",
    headers: {Authorization: `Bearer ${token}`}
  });
  if (!isRecord(result) || !isUser(result.user)) {
    throw new Error("Ungültige Antwort vom Authentifizierungsdienst.");
  }
  return result.user;
}

export async function registerInitialAdmin(setupToken: string, name: string, email: string): Promise<void> {
  const result = await request("/auth/admin/setup/register", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({setupToken, name, email})
  });
  if (!isRecord(result) || !isRecord(result.user) || typeof result.user.id !== "string") {
    throw new Error("Ungültige Antwort vom Authentifizierungsdienst.");
  }
}

export async function promoteInitialAdmin(setupToken: string, email: string, password: string): Promise<AuthResult> {
  return authResult(await request("/auth/admin/setup/promote", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({setupToken, email, password})
  }));
}

export async function listUsers(token: string): Promise<ManagedUser[]> {
  const result = await request("/admin/users", {
    method: "GET",
    headers: {Authorization: `Bearer ${token}`}
  });
  if (!isRecord(result) || !Array.isArray(result.users) || !result.users.every(isManagedUser)) {
    throw new Error("Ungültige Antwort vom Authentifizierungsdienst.");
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
    throw new Error("Ungültige Antwort vom Authentifizierungsdienst.");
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
      case 503: return "Die Registrierung ist derzeit nicht verfügbar.";
    }
  }
  return "Der Authentifizierungsdienst ist nicht erreichbar oder hat eine ungültige Antwort gesendet.";
}
