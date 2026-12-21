const SESSION_KEY = "restaurant.auth.token";

export function saveSession(token: string): void {
  sessionStorage.setItem(SESSION_KEY, token);
}

export function readSession(): string | null {
  return sessionStorage.getItem(SESSION_KEY);
}

export function clearSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
}
