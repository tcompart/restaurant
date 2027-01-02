import type {Metadata} from "next";
import Link from "next/link";
import SecuritySettings from "./security-settings";

export const metadata: Metadata = {
  title: "Sicherheit | Restaurant",
  description: "Zweiten Faktor und Backup-Codes für das Benutzerkonto verwalten"
};

export default function SecurityPage() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Sicherheit</h1>
      <p>
        Verwalte den zweiten Faktor für dein Konto: SMS an deine bestätigte
        Telefonnummer oder eine Authenticator-App.
      </p>
      <SecuritySettings />
      <p><Link href="/">Zurück zum Raumplan</Link></p>
    </main>
  );
}
