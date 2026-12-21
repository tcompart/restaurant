import type {Metadata} from "next";
import Link from "next/link";
import VerificationForm from "./verification-form";

export const metadata: Metadata = {
  title: "Verifikation | Restaurant",
  description: "Verifikation für die Restaurantverwaltung"
};

export default function VerificationPage() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Verifikation</h1>
      <p>
        Prüfe dein Postfach und öffne den Link in der E-Mail oder gib den
        Bestätigungscode ein. Ergänze anschließend Telefonnummer und Passwort.
      </p>
      <VerificationForm />
      <p>
        <Link href="/registrierung/">Zur Registrierung</Link>
      </p>
      <Link href="/">Zurück zum Raumplan</Link>
    </main>
  );
}
