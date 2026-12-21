"use client";

import Link from "next/link";
import {useState, type SubmitEvent} from "react";
import {errorMessage, login} from "../../lib/auth";
import {textField} from "../../lib/form-data";
import {saveSession} from "../../lib/session";

export default function LoginForm() {
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      const result = await login(textField(form, "email"), textField(form, "password"));
      try {
        saveSession(result.token);
      } catch {
        setError("Die Anmeldung konnte nicht im Browser gespeichert werden. Bitte überprüfe deine Browser-Einstellungen.");
        return;
      }
      setSuccess(true);
    } catch (error_) {
      setError(errorMessage(error_));
    } finally {
      setBusy(false);
    }
  }

  if (success) {
    return <p className="notice"><output>Du bist angemeldet.</output> <Link href="/">Zum Raumplan</Link></p>;
  }

  return (
    <form method="post" onSubmit={submit}>
      <fieldset disabled={busy}>
        <label htmlFor="email">E-Mail-Adresse</label>
        <input id="email" name="email" type="email" autoComplete="email" maxLength={254} required />
        <label htmlFor="password">Passwort</label>
        <input id="password" name="password" type="password" autoComplete="current-password" maxLength={128} required />
        <button type="submit">{busy ? "Wird angemeldet …" : "Anmelden"}</button>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
