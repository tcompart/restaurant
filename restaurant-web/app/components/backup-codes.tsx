export default function BackupCodes({codes}: Readonly<{ codes: string[] }>) {
  return (
    <div className="notice backup-codes">
      <p>
        <strong>Deine Backup-Codes</strong>
      </p>
      <p>
        Bewahre diese Codes sicher auf, zum Beispiel in einem Passwortmanager.
        Jeder Code funktioniert einmal, falls du keinen Zugriff auf dein Telefon
        oder deine Authenticator-App hast. Die Codes werden nur jetzt angezeigt.
      </p>
      <ul>
        {codes.map(code => <li key={code}><code>{code}</code></li>)}
      </ul>
    </div>
  );
}
