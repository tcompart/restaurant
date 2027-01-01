import type {Metadata} from "next";
import Link from "next/link";
import PasswordResetForm from "./password-reset-form";

export const metadata: Metadata = {
  title: "Neues Passwort | Restaurant",
  description: "Neues Passwort für die Restaurantverwaltung festlegen"
};

export default function PasswordResetPage() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Neues Passwort</h1>
      <p>
        Öffne den Link aus der E-Mail oder gib den Code ein und lege anschließend
        dein neues Passwort fest.
      </p>
      <PasswordResetForm />
      <p><Link href="/passwort-vergessen/">Neuen Link anfordern</Link></p>
      <Link href="/">Zurück zum Raumplan</Link>
    </main>
  );
}
