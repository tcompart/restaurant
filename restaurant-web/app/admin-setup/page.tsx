import type {Metadata} from "next";
import Link from "next/link";
import AdminSetupForm from "./admin-setup-form";

export const metadata: Metadata = {
  title: "Admin-Einrichtung | Restaurant",
  description: "Ersten Administrator für die Restaurantverwaltung einrichten"
};

export default function AdminSetupPage() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Admin-Einrichtung</h1>
      <p>
        Richte mit dem einmaligen Einrichtungs-Token aus den Server-Logs das erste
        Admin-Konto ein oder stufe ein bestehendes verifiziertes Konto hoch.
      </p>
      <AdminSetupForm />
      <Link href="/">Zurück zum Raumplan</Link>
    </main>
  );
}
