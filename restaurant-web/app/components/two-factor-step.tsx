"use client";

import {useEffect, useId, useState, type ReactNode, type SubmitEvent} from "react";
import type {TwoFactorMethod} from "../../lib/auth";
import {textField} from "../../lib/form-data";
import {
  METHOD_LABELS,
  SMS_COOLDOWN_SECONDS,
  cooldownAfterError,
  defaultMethod,
  smsButtonLabel,
  twoFactorErrorMessage
} from "../../lib/two-factor";

type TwoFactorStepProps = {
  methods: TwoFactorMethod[];
  submitLabel: string;
  busyLabel: string;
  onSendSms?: () => Promise<void>;
  onSubmit: (code: string, method: TwoFactorMethod, form: FormData) => Promise<void>;
  onCancel?: () => void;
  cancelLabel?: string;
  idPrefix?: string;
  errorContext?: "code" | "confirm";
  intro?: string;
  children?: ReactNode;
};

export default function TwoFactorStep({
  methods,
  submitLabel,
  busyLabel,
  onSendSms,
  onSubmit,
  onCancel,
  cancelLabel = "Abbrechen",
  idPrefix = "two-factor",
  errorContext = "code",
  intro,
  children
}: Readonly<TwoFactorStepProps>) {
  const prefix = `${idPrefix}-${useId()}`;
  const [method, setMethod] = useState<TwoFactorMethod>(() => defaultMethod(methods));
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [smsSent, setSmsSent] = useState(false);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown(current => Math.max(0, current - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function sendSms() {
    if (!onSendSms) return;
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await onSendSms();
      setSmsSent(true);
      setCooldown(SMS_COOLDOWN_SECONDS);
      setNotice("Wir haben dir einen Code per SMS geschickt. Er ist 10 Minuten gültig.");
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
    setError("");
    setBusy(true);
    try {
      await onSubmit(textField(form, "code").trim(), method, form);
    } catch (error_) {
      setError(twoFactorErrorMessage(error_, errorContext));
    } finally {
      setBusy(false);
    }
  }

  const smsAvailable = methods.includes("sms") && onSendSms !== undefined;

  return (
    <div className="two-factor">
      {intro && <p>{intro}</p>}
      <form method="post" onSubmit={submit}>
        <fieldset disabled={busy}>
          {methods.length > 1 && (
            <fieldset className="methods">
              <legend>Bestätigungsmethode</legend>
              {methods.map(option => (
                <label key={option} className="choice" htmlFor={`${prefix}-${option}`}>
                  <input
                    id={`${prefix}-${option}`}
                    type="radio"
                    name="method"
                    value={option}
                    checked={method === option}
                    onChange={() => { setMethod(option); setError(""); }}
                  />
                  {METHOD_LABELS[option]}
                </label>
              ))}
            </fieldset>
          )}
          {children}
          {method === "sms" && smsAvailable && (
            <div className="sms-send">
              <button type="button" className="secondary" onClick={() => void sendSms()} disabled={busy || cooldown > 0}>
                {smsButtonLabel(smsSent, cooldown)}
              </button>
            </div>
          )}
          <label htmlFor={`${prefix}-code`}>
            {method === "backup" ? "Backup-Code" : "Bestätigungscode"}
          </label>
          <input
            id={`${prefix}-code`}
            name="code"
            type="text"
            autoComplete="one-time-code"
            inputMode={method === "backup" ? "text" : "numeric"}
            maxLength={method === "backup" ? 32 : 6}
            pattern={method === "backup" ? undefined : "[0-9]{6}"}
            required
            spellCheck={false}
          />
          <button type="submit">{busy ? busyLabel : submitLabel}</button>
        </fieldset>
        {notice && <p className="notice"><output>{notice}</output></p>}
        {error && <p className="error" role="alert">{error}</p>}
      </form>
      {onCancel && (
        <p><button type="button" className="link-button" onClick={onCancel}>{cancelLabel}</button></p>
      )}
    </div>
  );
}
