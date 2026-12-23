"use client";

import Link from "next/link";
import {useEffect, useState, type SubmitEvent} from "react";
import {errorMessage, promoteInitialAdmin, registerInitialAdmin} from "../../lib/auth";
import {textField} from "../../lib/form-data";
import {saveSession} from "../../lib/session";

type SetupMode = "register" | "promote";

export default function AdminSetupForm() {
  const [mode, setMode] = useState<SetupMode>("register");
  const [token, setToken] = useState("");
  const [error, setError] = useState("");
  const [registered, setRegistered] = useState(false);
  const [promoted, setPromoted] = useState(false);
  const [sessionError, setSessionError] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const setupToken = fragment.get("token");
    if (setupToken) {
      setToken(setupToken);
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      if (mode === "register") {
        await registerInitialAdmin(token, textField(form, "name"), textField(form, "email"));
        setToken("");
        setRegistered(true);
      } else {
        const result = await promoteInitialAdmin(token, textField(form, "email"), textField(form, "password"));
        setToken("");
        setPromoted(true);
        try {
          saveSession(result.token);
        } catch {
          setSessionError(true);
        }
      }
    } catch (error_) {
      setError(errorMessage(error_));
    } finally {
      setBusy(false);
    }
  }

  if (registered) {
    return (
      <p className="notice">
        <output>
          Wir haben eine Bestätigungs-E-Mail versendet. Öffne den Link in der E-Mail,
          um Telefonnummer und Passwort festzulegen und das Admin-Konto zu aktivieren.
        </output>{" "}
        <Link href="/verifizierung/">Zur Verifikation</Link>
      </p>
    );
  }

  if (promoted) {
    return (
      <p className="notice">
        <output>{sessionError
          ? "Dein Konto wurde zum Admin erhoben, aber die Anmeldung konnte nicht gespeichert werden. Bitte melde dich erneut an."
          : "Dein Konto wurde zum Admin erhoben und du bist angemeldet."}</output>{" "}
        <Link href="/">Zum Raumplan</Link>
      </p>
    );
  }

  function getTextDependingOnBusy() {
    if (busy) {
      return "Wird verarbeitet …";
    }
    return mode === "register" ? "Admin-Einrichtung starten" : "Konto zum Admin erheben";
  }

  return (
    <>
      <div role="tablist" aria-label="Einrichtungsart">
        <button type="button" role="tab" aria-selected={mode === "register"}
          onClick={() => { setMode("register"); setError(""); }}>
          Neues Admin-Konto
        </button>{" "}
        <button type="button" role="tab" aria-selected={mode === "promote"}
          onClick={() => { setMode("promote"); setError(""); }}>
          Bestehendes Konto hochstufen
        </button>
      </div>
      <form method="post" onSubmit={submit}>
        <fieldset disabled={busy}>
          <label htmlFor="setup-token">Einrichtungs-Token</label>
          <input id="setup-token" name="setupToken" type="text" autoComplete="one-time-code"
            value={token} onChange={event => setToken(event.target.value)} maxLength={256} required spellCheck={false} />
          {mode === "register" && (
            <>
              <label htmlFor="name">Name</label>
              <input id="name" name="name" type="text" autoComplete="name" maxLength={100} required />
            </>
          )}
          <label htmlFor="email">E-Mail-Adresse</label>
          <input id="email" name="email" type="email" autoComplete="email" maxLength={254} required />
          {mode === "promote" && (
            <>
              <label htmlFor="password">Passwort</label>
              <input id="password" name="password" type="password" autoComplete="current-password" maxLength={128} required />
            </>
          )}
          <button type="submit">
            {getTextDependingOnBusy()}
          </button>
        </fieldset>
        {error && <p className="error" role="alert">{error}</p>}
      </form>
    </>
  );
}
