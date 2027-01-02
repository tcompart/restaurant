"use client";

import Link from "next/link";
import {useState, type SubmitEvent} from "react";
import TwoFactorStep from "../components/two-factor-step";
import {
  completeLoginTwoFactor,
  errorMessage,
  isTwoFactorChallenge,
  login,
  requestLoginSmsCode,
  type TwoFactorChallenge,
  type TwoFactorMethod
} from "../../lib/auth";
import {textField} from "../../lib/form-data";
import {saveSession} from "../../lib/session";

export default function LoginForm() {
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [busy, setBusy] = useState(false);
  const [challenge, setChallenge] = useState<TwoFactorChallenge | null>(null);

  function finishLogin(token: string) {
    try {
      saveSession(token);
    } catch {
      setError("Die Anmeldung konnte nicht im Browser gespeichert werden. Bitte überprüfe deine Browser-Einstellungen.");
      return;
    }
    setChallenge(null);
    setSuccess(true);
  }

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      const result = await login(textField(form, "email"), textField(form, "password"));
      if (isTwoFactorChallenge(result)) {
        setChallenge(result);
        return;
      }
      finishLogin(result.token);
    } catch (error_) {
      setError(errorMessage(error_));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(code: string, method: TwoFactorMethod) {
    if (!challenge) return;
    const result = await completeLoginTwoFactor(challenge.challengeToken, code, method);
    finishLogin(result.token);
  }

  if (success) {
    return <p className="notice"><output>Du bist angemeldet.</output> <Link href="/">Zum Raumplan</Link></p>;
  }

  if (challenge) {
    return (
      <section aria-labelledby="two-factor-heading">
        <h2 id="two-factor-heading">Zweiter Faktor</h2>
        <TwoFactorStep
          methods={challenge.methods}
          intro="Dein Konto ist mit einem zweiten Faktor geschützt. Bestätige die Anmeldung mit einem Code. Die Bestätigung ist fünf Minuten gültig."
          submitLabel="Anmeldung bestätigen"
          busyLabel="Wird geprüft …"
          onSendSms={challenge.methods.includes("sms")
            ? () => requestLoginSmsCode(challenge.challengeToken)
            : undefined}
          onSubmit={submitCode}
          onCancel={() => { setChallenge(null); setError(""); }}
          cancelLabel="Zurück zur Anmeldung"
        />
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    );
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
