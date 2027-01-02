"use client";

import {QRCodeSVG} from "qrcode.react";
import {useState} from "react";

export default function TotpSetupDetails({setup}: Readonly<{ setup: { secret: string; otpauthUri: string } }>) {
  const [copyMessage, setCopyMessage] = useState("");
  const groupedSecret = setup.secret.match(/.{1,4}/gs)?.join(" ") ?? "";

  async function copySecret() {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(setup.secret);
      setCopyMessage("Schlüssel kopiert.");
    } catch {
      setCopyMessage("Kopieren ist nicht möglich. Markiere den Schlüssel und kopiere ihn selbst oder trage ihn von Hand ein.");
    }
  }

  return (
    <div className="totp-setup">
      <p>
        Scanne den QR-Code mit deiner Authenticator-App. Falls du nicht scannen
        kannst, trage den Schlüssel darunter von Hand ein. Gib anschließend den
        angezeigten sechsstelligen Code ein.
      </p>
      <QRCodeSVG
        value={setup.otpauthUri}
        size={220}
        marginSize={4}
        title="QR-Code zum Einrichten der Authenticator-App"
        aria-label="QR-Code zum Einrichten der Authenticator-App"
      />
      <p>Schlüssel für die manuelle Eingabe:</p>
      <div className="totp-manual">
        <code
          className="token totp-secret"
          aria-label={`Schlüssel für die manuelle Eingabe: ${setup.secret}`}
        >
          {groupedSecret}
        </code>
        <button type="button" className="secondary" onClick={() => void copySecret()}>
          Kopieren
        </button>
      </div>
      <p className="totp-copy-status"><output>{copyMessage}</output></p>
      <p>
        <a href={setup.otpauthUri}>In der Authenticator-App öffnen</a>
      </p>
    </div>
  );
}
