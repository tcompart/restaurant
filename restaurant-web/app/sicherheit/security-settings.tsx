"use client";

import Link from "next/link";
import {useEffect, useState} from "react";
import BackupCodes from "../components/backup-codes";
import TotpSetupDetails from "./totp-setup-details";
import TwoFactorStep from "../components/two-factor-step";
import {
  AuthRequestError,
  confirmTotpSetup,
  disableTotp,
  getTwoFactorStatus,
  regenerateBackupCodes,
  requestTwoFactorSmsCode,
  startTotpSetup,
  type TotpSetup,
  type TwoFactorMethod,
  type TwoFactorStatus
} from "../../lib/auth";
import {textField} from "../../lib/form-data";
import {readSession} from "../../lib/session";
import {statusMethods, twoFactorErrorMessage} from "../../lib/two-factor";

type Action = "regenerate" | "disable" | null;
type InitialStatus =
  | {kind: "loaded"; status: TwoFactorStatus}
  | {kind: "unauthenticated"}
  | {kind: "failed"; message: string};

function sessionToken(): string | null {
  try {
    return readSession();
  } catch {
    return null;
  }
}

async function loadInitialStatus(): Promise<InitialStatus> {
  const token = sessionToken();
  if (!token) return {kind: "unauthenticated"};

  try {
    return {kind: "loaded", status: await getTwoFactorStatus(token)};
  } catch (error) {
    if (error instanceof AuthRequestError && error.status === 401) {
      return {kind: "unauthenticated"};
    }
    return {kind: "failed", message: twoFactorErrorMessage(error)};
  }
}

function smsStatusLabel({smsEnabled, phoneVerified}: TwoFactorStatus): string {
  if (smsEnabled) return "aktiv, deine Telefonnummer ist bestätigt";
  return phoneVerified ? "aktiv" : "nicht aktiv, Telefonnummer noch nicht bestätigt";
}

function SecurityStatus({status}: Readonly<{ status: TwoFactorStatus }>) {
  return (
    <section aria-labelledby="status-heading">
      <h2 id="status-heading">Status</h2>
      <dl className="status-list">
        <dt>Zweiter Faktor</dt>
        <dd>{status.twoFactorEnabled ? "aktiv" : "nicht aktiv"}</dd>
        <dt>SMS</dt>
        <dd>{smsStatusLabel(status)}</dd>
        <dt>Authenticator-App (TOTP)</dt>
        <dd>{status.totpEnabled ? "aktiv" : "nicht aktiv"}</dd>
        <dt>Verbleibende Backup-Codes</dt>
        <dd>{status.backupCodesRemaining}</dd>
      </dl>
      {!status.phoneVerified && (
        <p><Link href="/telefon-bestaetigen/">Telefonnummer bestätigen</Link></p>
      )}
    </section>
  );
}

function TotpEnrollment({setup, busy, error, onStart, onConfirm, onCancel}: Readonly<{
  setup: TotpSetup | null;
  busy: boolean;
  error: string;
  onStart: () => Promise<void>;
  onConfirm: (code: string) => Promise<void>;
  onCancel: () => void;
}>) {
  return (
    <section aria-labelledby="totp-heading">
      <h2 id="totp-heading">Authenticator-App einrichten</h2>
      {!setup ? (
        <>
          <p>
            Nutze eine Authenticator-App als Alternative zur SMS. Du erhältst
            einen Schlüssel, den du in der App einträgst.
          </p>
          <p>
            <button type="button" onClick={() => void onStart()} disabled={busy}>
              {busy ? "Wird vorbereitet …" : "Einrichtung starten"}
            </button>
          </p>
        </>
      ) : (
        <>
          <TotpSetupDetails key={setup.otpauthUri} setup={setup} />
          <form method="post" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            void onConfirm(textField(form, "code").trim());
          }}>
            <fieldset disabled={busy}>
              <label htmlFor="totp-confirm-code">Code aus der Authenticator-App</label>
              <input id="totp-confirm-code" name="code" type="text" autoComplete="one-time-code"
                inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required spellCheck={false} />
              <button type="submit">{busy ? "Wird geprüft …" : "Authenticator-App aktivieren"}</button>
            </fieldset>
            {error && <p className="error" role="alert">{error}</p>}
          </form>
          <p>
            <button type="button" className="link-button" onClick={onCancel}>
              Einrichtung abbrechen
            </button>
          </p>
        </>
      )}
    </section>
  );
}

export default function SecuritySettings() {
  const [loading, setLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [status, setStatus] = useState<TwoFactorStatus | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<TotpSetup | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);
  const [action, setAction] = useState<Action>(null);

  async function loadStatus(token: string) {
    const loaded = await getTwoFactorStatus(token);
    setStatus(loaded);
  }

  useEffect(() => {
    let active = true;
    void loadInitialStatus().then(result => {
      if (!active) return;
      switch (result.kind) {
        case "loaded":
          setStatus(result.status);
          break;
        case "unauthenticated":
          setUnauthenticated(true);
          break;
        case "failed":
          setError(result.message);
          break;
      }
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  function requireToken(): string {
    const token = sessionToken();
    if (!token) {
      setUnauthenticated(true);
      throw new Error("Nicht angemeldet.");
    }
    return token;
  }

  async function beginSetup() {
    setError("");
    setNotice("");
    setBackupCodes(null);
    setBusy(true);
    try {
      setSetup(await startTotpSetup(requireToken()));
    } catch (error_) {
      setError(twoFactorErrorMessage(error_));
    } finally {
      setBusy(false);
    }
  }

  async function confirmSetup(code: string) {
    setError("");
    setBusy(true);
    try {
      const token = requireToken();
      const codes = await confirmTotpSetup(token, code);
      setSetup(null);
      setBackupCodes(codes ?? null);
      setNotice("Die Authenticator-App ist jetzt als zweiter Faktor aktiv.");
      await loadStatus(token);
    } catch (error_) {
      setError(twoFactorErrorMessage(error_, "code"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmAction(code: string, method: TwoFactorMethod, form: FormData) {
    const token = requireToken();
    const password = textField(form, "password");
    if (action === "disable") {
      await disableTotp(token, password, code, method);
      setBackupCodes(null);
      setNotice("Die Authenticator-App wurde entfernt.");
    } else {
      setBackupCodes(await regenerateBackupCodes(token, password, code, method));
      setNotice("Es wurden neue Backup-Codes erstellt. Die bisherigen Codes sind nicht mehr gültig.");
    }
    setAction(null);
    await loadStatus(token);
  }

  if (loading) return <p><output>Wird geladen …</output></p>;

  if (unauthenticated) {
    return (
      <p className="notice">
        Bitte melde dich zuerst an, um deine Sicherheitseinstellungen zu sehen.{" "}
        <Link href="/anmeldung/">Zur Anmeldung</Link>
      </p>
    );
  }

  const methods = status ? statusMethods(status) : [];

  return (
    <div className="security">
      {error && !setup && action === null && <p className="error" role="alert">{error}</p>}
      {notice && <p className="notice"><output>{notice}</output></p>}
      {backupCodes && <BackupCodes codes={backupCodes} />}

      {status && <SecurityStatus status={status} />}

      {status && !status.totpEnabled && (
        <TotpEnrollment
          setup={setup}
          busy={busy}
          error={error}
          onStart={beginSetup}
          onConfirm={confirmSetup}
          onCancel={() => { setSetup(null); setError(""); }}
        />
      )}

      {status?.twoFactorEnabled && action === null && (
        <section aria-labelledby="manage-heading">
          <h2 id="manage-heading">Backup-Codes und Authenticator-App</h2>
          <p>
            <button type="button" className="secondary" onClick={() => { setAction("regenerate"); setError(""); setNotice(""); }}>
              Neue Backup-Codes erstellen
            </button>
          </p>
          {status.totpEnabled && (
            <p>
              <button type="button" className="secondary" onClick={() => { setAction("disable"); setError(""); setNotice(""); }}>
                Authenticator-App entfernen
              </button>
            </p>
          )}
        </section>
      )}

      {status && action !== null && (
        <section aria-labelledby="action-heading">
          <h2 id="action-heading">
            {action === "disable" ? "Authenticator-App entfernen" : "Neue Backup-Codes erstellen"}
          </h2>
          <TwoFactorStep
            methods={methods}
            idPrefix={action}
            errorContext="confirm"
            intro={action === "disable"
              ? "Bestätige das Entfernen mit deinem Passwort und einem aktuellen Code. Eine bestätigte Telefonnummer bleibt bestätigt, SMS bleibt dann als zweiter Faktor aktiv."
              : "Bestätige das Erstellen neuer Backup-Codes mit deinem Passwort und einem aktuellen Code. Bisherige Backup-Codes werden ungültig."}
            submitLabel={action === "disable" ? "Authenticator-App entfernen" : "Neue Backup-Codes erstellen"}
            busyLabel="Wird geprüft …"
            onSendSms={methods.includes("sms")
              ? async () => { await requestTwoFactorSmsCode(requireToken()); }
              : undefined}
            onSubmit={confirmAction}
            onCancel={() => { setAction(null); setError(""); }}
          >
            <label htmlFor={`${action}-password`}>Passwort</label>
            <input id={`${action}-password`} name="password" type="password"
              autoComplete="current-password" maxLength={128} required />
          </TwoFactorStep>
        </section>
      )}
    </div>
  );
}
