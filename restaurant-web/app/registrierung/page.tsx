import type {Metadata} from "next";
import Link from "next/link";
import RegistrationForm from "./registration-form";

export const metadata: Metadata = {
  title: "Registrierung | Restaurant",
  description: "Registrierung für die Restaurantverwaltung"
};

export default function RegistrationPage() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Registrierung</h1>
      <p>
        Erstelle mit deinem Namen und deiner E-Mail-Adresse ein Benutzerkonto.
      </p>
      <RegistrationForm />
      <p>
        <Link href="/verifizierung/">Zur Verifikation</Link>
      </p>
      <Link href="/">Zurück zum Raumplan</Link>
    </main>
  );
}
