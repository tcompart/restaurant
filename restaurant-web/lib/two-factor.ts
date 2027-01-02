import {AuthRequestError, errorMessage, type TwoFactorMethod, type TwoFactorStatus} from "./auth.ts";

export const SMS_COOLDOWN_SECONDS = 60;

export function smsButtonLabel(sent: boolean, cooldown: number): string {
  if (cooldown > 0) return `Erneut senden in ${cooldown} Sekunden`;
  return sent ? "Code erneut per SMS senden" : "Code per SMS senden";
}

export const METHOD_LABELS: Record<TwoFactorMethod, string> = {
  sms: "SMS an meine Telefonnummer",
  totp: "Authenticator-App (TOTP)",
  backup: "Backup-Code"
};

export function defaultMethod(methods: TwoFactorMethod[]): TwoFactorMethod {
  return methods.includes("sms") ? "sms" : methods[0] ?? "totp";
}

export function statusMethods(status: TwoFactorStatus): TwoFactorMethod[] {
  const methods: TwoFactorMethod[] = [];
  if (status.smsEnabled) methods.push("sms");
  if (status.totpEnabled) methods.push("totp");
  if (methods.length > 0 && status.backupCodesRemaining > 0) methods.push("backup");
  return methods;
}

type TwoFactorErrorContext = "code" | "sms" | "confirm";

const unauthorizedMessages: Record<TwoFactorErrorContext, string> = {
  code: "Der Code ist ungültig oder abgelaufen. Bitte überprüfe ihn oder fordere einen neuen an.",
  sms: "Die Bestätigung ist abgelaufen. Bitte beginne den Vorgang erneut.",
  confirm: "Das Passwort oder der Code ist ungültig. Bitte überprüfe deine Eingaben."
};

export function twoFactorErrorMessage(error: unknown, context: TwoFactorErrorContext = "code"): string {
  if (!(error instanceof AuthRequestError)) return errorMessage(error);

  switch (error.status) {
    case 401:
      return unauthorizedMessages[context];
    case 429: {
      const seconds = error.retryAfterSeconds;
      return seconds
        ? `Zu viele Anfragen. Bitte warte ${seconds} Sekunden und versuche es erneut.`
        : "Zu viele Anfragen. Bitte warte einen Moment und versuche es erneut.";
    }
    case 503:
      return "Der SMS-Versand ist derzeit nicht verfügbar. Bitte versuche es später erneut oder nutze eine andere Methode.";
    default:
      return errorMessage(error);
  }
}

export function cooldownAfterError(error: unknown): number | undefined {
  if (error instanceof AuthRequestError && error.status === 429) {
    return error.retryAfterSeconds ?? SMS_COOLDOWN_SECONDS;
  }
  return undefined;
}
