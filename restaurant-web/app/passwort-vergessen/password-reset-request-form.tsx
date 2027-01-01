"use client";

import {useState, type SubmitEvent} from "react";
import {AuthRequestError, errorMessage, requestPasswordReset} from "../../lib/auth";
import {textField} from "../../lib/form-data";

export default function PasswordResetRequestForm() {
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      await requestPasswordReset(textField(form, "email"));
      setSent(true);
    } catch (error_) {
      setError(error_ instanceof AuthRequestError && error_.status === 503
        ? "Das Zurücksetzen des Passworts ist derzeit nicht verfügbar."
        : errorMessage(error_));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <p className="notice">
        <output>
          Falls zu dieser Adresse ein bestätigtes Konto besteht, haben wir dir einen Link geschickt.
          Er ist eine Stunde gültig.
        </output>
      </p>
    );
  }

  return (
    <form method="post" onSubmit={submit}>
      <fieldset disabled={busy}>
        <label htmlFor="email">E-Mail-Adresse</label>
        <input id="email" name="email" type="email" autoComplete="email" maxLength={254} required />
        <button type="submit">{busy ? "Wird gesendet …" : "Link anfordern"}</button>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
