import type {Metadata} from "next";
import Link from "next/link";
import PhoneVerificationForm from "./phone-verification-form";

export const metadata: Metadata = {
  title: "Telefonnummer bestätigen | Restaurant",
  description: "Telefonnummer für die Anmeldung mit zweitem Faktor bestätigen"
};

export default function PhoneVerificationPage() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Telefonnummer bestätigen</h1>
      <p>
        Bestätige deine Telefonnummer mit einem Code per SMS. Danach kannst du
        SMS als zweiten Faktor bei der Anmeldung und beim Zurücksetzen des
        Passworts verwenden. Dieser Schritt ist freiwillig.
      </p>
      <PhoneVerificationForm />
      <Link href="/">Zurück zum Raumplan</Link>
    </main>
  );
}
