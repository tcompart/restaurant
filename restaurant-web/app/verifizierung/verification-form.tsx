"use client";

import Link from "next/link";
import {useEffect, useState, type SubmitEvent} from "react";
import {completeRegistration, errorMessage} from "../../lib/auth";
import {textField} from "../../lib/form-data";
import {saveSession} from "../../lib/session";

export default function VerificationForm() {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [sessionError, setSessionError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const token = fragment.get("token");
    if (token) {
      setCode(token);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      const result = await completeRegistration(code, textField(form, "phone"), textField(form, "password"));
      setCode("");
      setSuccess(true);
      try {
        saveSession(result.token);
      } catch {
        setSessionError(true);
      }
    } catch (error_) {
      setError(errorMessage(error_));
    } finally {
      setBusy(false);
    }
  }

  if (success) {
    return (
      <p className="notice">
        <output>{sessionError
          ? "Dein Konto wurde bestätigt, aber die Anmeldung konnte nicht gespeichert werden. Bitte überprüfe deine Browser-Einstellungen und melde dich erneut an."
          : "Dein Konto wurde bestätigt und du bist angemeldet."}</output>{" "}
        <Link href="/">Zum Raumplan</Link>
        {!sessionError && (
          <>
            {" "}
            <Link href="/telefon-bestaetigen/">Telefonnummer bestätigen (optional)</Link>
          </>
        )}
      </p>
    );
  }

  return (
    <form method="post" onSubmit={submit}>
      <fieldset disabled={busy}>
        <label htmlFor="verification-code">Bestätigungscode</label>
        <input id="verification-code" name="code" type="text" autoComplete="one-time-code"
          value={code} onChange={event => setCode(event.target.value)} maxLength={256} required spellCheck={false} />
        <label htmlFor="phone">Telefonnummer</label>
        <input id="phone" name="phone" type="tel" autoComplete="tel" maxLength={32} required />
        <label htmlFor="password">Passwort</label>
        <input id="password" name="password" type="password" autoComplete="new-password" maxLength={128} required />
        <button type="submit">{busy ? "Wird bestätigt …" : "Registrierung abschließen"}</button>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
