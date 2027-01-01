import type {Metadata} from "next";
import Link from "next/link";
import PasswordResetRequestForm from "./password-reset-request-form";

export const metadata: Metadata = {
  title: "Passwort vergessen | Restaurant",
  description: "Link zum Zurücksetzen des Passworts anfordern"
};

export default function ForgottenPasswordPage() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Passwort vergessen</h1>
      <p>
        Gib die E-Mail-Adresse deines Kontos ein. Wir schicken dir einen Link,
        mit dem du ein neues Passwort festlegst.
      </p>
      <PasswordResetRequestForm />
      <p><Link href="/anmeldung/">Zur Anmeldung</Link></p>
      <Link href="/">Zurück zum Raumplan</Link>
    </main>
  );
}
