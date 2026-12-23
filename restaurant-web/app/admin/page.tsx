import type {Metadata} from "next";
import Link from "next/link";
import UserManagement from "./user-management";

export const metadata: Metadata = {
  title: "Admin-Bereich | Restaurant",
  description: "Benutzerrollen für die Restaurantverwaltung verwalten"
};

export default function AdminPage() {
  return (
    <main>
      <p className="eyebrow">Restaurant</p>
      <h1>Admin-Bereich</h1>
      <p>Verwalte hier verifizierte Konten und vergib oder entziehe die STAFF-Rolle.</p>
      <UserManagement />
      <Link href="/">Zurück zum Raumplan</Link>
    </main>
  );
}
