"use client";

import Link from "next/link";
import {useEffect, useState, type SubmitEvent} from "react";
import BackupCodes from "../components/backup-codes";
import {
  AuthRequestError,
  confirmPhoneVerification,
  getTwoFactorStatus,
  requestPhoneVerification
} from "../../lib/auth";
import {textField} from "../../lib/form-data";
import {readSession} from "../../lib/session";
import {
  SMS_COOLDOWN_SECONDS,
  cooldownAfterError,
  smsButtonLabel,
  twoFactorErrorMessage
} from "../../lib/two-factor";

type View = "loading" | "unauthenticated" | "ready" | "verified" | "done";

const verificationMessages = {
  verified: "Deine Telefonnummer ist bereits bestätigt. SMS ist als zweiter Faktor aktiv.",
  done: "Deine Telefonnummer ist bestätigt. SMS ist jetzt als zweiter Faktor aktiv."
};

function sessionToken(): string | null {
  try {
    return readSession();
  } catch {
    return null;
  }
}

async function loadPhoneVerification(): Promise<{view: "unauthenticated" | "ready" | "verified"; error?: string}> {
  const token = sessionToken();
  if (!token) return {view: "unauthenticated"};

  try {
    const status = await getTwoFactorStatus(token);
    return {view: status.phoneVerified ? "verified" : "ready"};
  } catch (error) {
    if (error instanceof AuthRequestError && error.status === 401) {
      return {view: "unauthenticated"};
    }
    return {view: "ready", error: twoFactorErrorMessage(error)};
  }
}

export default function PhoneVerificationForm() {
  const [view, setView] = useState<View>("loading");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [backupCodes, setBackupCodes] = useState<string[] | null>(null);

  useEffect(() => {
    let active = true;
    void loadPhoneVerification().then(result => {
      if (!active) return;
      if (result.error !== undefined) setError(result.error);
      setView(result.view);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown(current => Math.max(0, current - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function sendCode() {
    const token = sessionToken();
    if (!token) {
      setView("unauthenticated");
      return;
    }
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await requestPhoneVerification(token);
      setSent(true);
      setCooldown(SMS_COOLDOWN_SECONDS);
      setNotice("Wir haben dir einen Code per SMS an deine hinterlegte Telefonnummer geschickt. Er ist 10 Minuten gültig.");
    } catch (error_) {
      const wait = cooldownAfterError(error_);
      if (wait !== undefined) setCooldown(wait);
      setError(twoFactorErrorMessage(error_, "sms"));
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const token = sessionToken();
    if (!token) {
      setView("unauthenticated");
      return;
    }
    setError("");
    setBusy(true);
    try {
      const result = await confirmPhoneVerification(token, textField(form, "code").trim());
      setBackupCodes(result.backupCodes ?? null);
      setNotice("");
      setView("done");
    } catch (error_) {
      setError(twoFactorErrorMessage(error_, "code"));
    } finally {
      setBusy(false);
    }
  }

  if (view === "loading") {
    return <p><output>Wird geladen …</output></p>;
  }

  if (view === "unauthenticated") {
    return (
      <p className="notice">
        Bitte melde dich zuerst an, um deine Telefonnummer zu bestätigen.{" "}
        <Link href="/anmeldung/">Zur Anmeldung</Link>
      </p>
    );
  }

  if (view === "verified" || view === "done") {
    return (
      <div>
        <p className="notice">
          <output>{verificationMessages[view]}</output>
        </p>
        {backupCodes && <BackupCodes codes={backupCodes} />}
        <p><Link href="/sicherheit/">Zu den Sicherheitseinstellungen</Link></p>
      </div>
    );
  }

  return (
    <div>
      <p>
        <button type="button" className="secondary" onClick={() => void sendCode()} disabled={busy || cooldown > 0}>
          {smsButtonLabel(sent, cooldown)}
        </button>
      </p>
      {notice && <p className="notice"><output>{notice}</output></p>}
      <form method="post" onSubmit={submit}>
        <fieldset disabled={busy}>
          <label htmlFor="phone-code">Bestätigungscode</label>
          <input id="phone-code" name="code" type="text" autoComplete="one-time-code" inputMode="numeric"
            pattern="[0-9]{6}" maxLength={6} required spellCheck={false} />
          <button type="submit">{busy ? "Wird geprüft …" : "Telefonnummer bestätigen"}</button>
        </fieldset>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
      <p><Link href="/sicherheit/">Zu den Sicherheitseinstellungen</Link></p>
    </div>
  );
}
