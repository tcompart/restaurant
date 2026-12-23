"use client";

import {useRouter} from "next/navigation";
import {useState, type SubmitEvent} from "react";
import {errorMessage, register} from "../../lib/auth";
import {textField} from "../../lib/form-data";

export default function RegistrationForm() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    setBusy(true);
    try {
      await register(textField(form, "name"), textField(form, "email"));
      router.push("/verifizierung/");
    } catch (error_) {
      setError(errorMessage(error_));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form method="post" onSubmit={submit}>
      <fieldset disabled={busy}>
        <label htmlFor="name">Name</label>
        <input id="name" name="name" type="text" autoComplete="name" maxLength={100} required />
        <label htmlFor="email">E-Mail-Adresse</label>
        <input id="email" name="email" type="email" autoComplete="email" maxLength={254} required />
        <button type="submit">{busy ? "Wird registriert …" : "Registrieren"}</button>
      </fieldset>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
