"use client";

import Link from "next/link";
import {useEffect, useState, type SubmitEvent} from "react";
import TwoFactorStep from "../components/two-factor-step";
import {
  AuthRequestError,
  errorMessage,
  requestPasswordResetSmsCode,
  resetPassword,
  resetPasswordWithTwoFactor,
  type TwoFactorChallenge,
  type TwoFactorMethod
} from "../../lib/auth";
import {textField} from "../../lib/form-data";

type PendingReset = {challenge: TwoFactorChallenge; resetToken: string; password: string};

export default function PasswordResetForm() {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<PendingReset | null>(null);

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
    const password = textField(form, "password");
    setError("");
    setBusy(true);
    try {
      const result = await resetPassword(code, password);
      if (result.twoFactorRequired) {
        setPending({challenge: result, resetToken: code, password});
        return;
      }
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

  async function submitCode(twoFactorCode: string, method: TwoFactorMethod) {
    if (!pending) return;
    await resetPasswordWithTwoFactor(
      pending.challenge.challengeToken,
      pending.resetToken,
      pending.password,
      twoFactorCode,
      method
    );
    setPending(null);
    setSuccess(true);
  }

  if (success) {
    return (
      <p className="notice">
        <output>Dein Passwort wurde geändert.</output>{" "}
        <Link href="/anmeldung/">Zur Anmeldung</Link>
      </p>
    );
  }

  if (pending) {
    return (
      <section aria-labelledby="reset-two-factor-heading">
        <h2 id="reset-two-factor-heading">Zweiter Faktor</h2>
        <TwoFactorStep
          methods={pending.challenge.methods}
          intro="Dein Passwort wurde noch nicht geändert. Bestätige das Zurücksetzen zusätzlich mit einem Code. Die Bestätigung ist fünf Minuten gültig."
          submitLabel="Passwort ändern"
          busyLabel="Wird gespeichert …"
          onSendSms={pending.challenge.methods.includes("sms")
            ? () => requestPasswordResetSmsCode(pending.challenge.challengeToken, pending.resetToken)
            : undefined}
          onSubmit={submitCode}
          onCancel={() => setPending(null)}
          cancelLabel="Abbrechen und neues Passwort erneut eingeben"
        />
      </section>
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
