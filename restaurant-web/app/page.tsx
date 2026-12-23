import Link from "next/link";
import SessionStatus from "./session-status";

export default function Home() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Raumplan</h1>
      <p>
        Hier entsteht die Übersicht für Räume und Tische.
        Der Raumplan ist noch nicht mit dem Backend verbunden.
      </p>
      <SessionStatus />
      <nav aria-label="Benutzerkonto">
        <Link href="/registrierung/">Registrierung</Link>
        <Link href="/verifizierung/">Verifikation</Link>
        <Link href="/anmeldung/">Anmeldung</Link>
      </nav>
    </main>
  );
}
