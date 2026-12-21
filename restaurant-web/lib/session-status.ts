import {AuthRequestError} from "./auth.ts";
import {clearSession} from "./session.ts";

export function sessionCheckErrorMessage(error: unknown): string {
  if (!(error instanceof AuthRequestError) || error.status !== 401) {
    return "Deine Anmeldung konnte nicht überprüft werden.";
  }

  try {
    clearSession();
    return "Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.";
  } catch {
    return "Die abgelaufene Anmeldung konnte nicht aus dem Browser entfernt werden.";
  }
}
