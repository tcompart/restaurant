import type {Metadata} from "next";
import Link from "next/link";
import LoginForm from "./login-form";

export const metadata: Metadata = {
  title: "Anmeldung | Restaurant",
  description: "Anmeldung für die Restaurantverwaltung"
};

export default function LoginPage() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Anmeldung</h1>
      <p>Melde dich mit deiner E-Mail-Adresse und deinem Passwort an.</p>
      <LoginForm />
      <p><Link href="/passwort-vergessen/">Passwort vergessen?</Link></p>
      <p><Link href="/registrierung/">Zur Registrierung</Link></p>
      <Link href="/">Zurück zum Raumplan</Link>
    </main>
  );
}
