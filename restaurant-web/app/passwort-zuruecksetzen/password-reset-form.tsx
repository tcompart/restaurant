"use client";

import Link from "next/link";
import {useEffect, useState, type SubmitEvent} from "react";
import {AuthRequestError, errorMessage, resetPassword} from "../../lib/auth";
import {textField} from "../../lib/form-data";

export default function PasswordResetForm() {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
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
      await resetPassword(code, textField(form, "password"));
      setCode("");
      setSuccess(true);
    } catch (error_) {
      setError(error_ instanceof AuthRequestError && error_.status === 401
        ? "Der Link ist ungültig, bereits verwendet oder abgelaufen. Fordere bitte einen neuen an."
        : errorMessage(error_));
    } finally {
      setBusy(false);
    }
  }

  if (success) {
    return (
      <p className="notice">
        <output>Dein Passwort wurde geändert.</output>{" "}
        <Link href="/anmeldung/">Zur Anmeldung</Link>
      </p>
    );
  }

  return (
    <form method="post" onSubmit={submit}>
      <fieldset disabled={busy}>
        <label htmlFor="reset-code">Code</label>
        <input id="reset-code" name="code" type="text" autoComplete="one-time-code"
          value={code} onChange={event => setCode(event.target.value)} maxLength={256} required spellCheck={false} />
        <label htmlFor="password">Neues Passwort</label>
        <input id="password" name="password" type="password" autoComplete="new-password" maxLength={128} required />
        <button type="submit">{busy ? "Wird gespeichert …" : "Passwort ändern"}</button>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
