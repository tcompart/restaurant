"use client";

import Link from "next/link";
import {useEffect, useState} from "react";
import {errorMessage, listUsers, updateUserRoles, type ManagedUser} from "../../lib/auth";
import {readSession} from "../../lib/session";

function getTextForStaffButton(busy: boolean, isStaff: boolean) {
  if (busy) {
    return "Wird gespeichert …";
  }
  return isStaff ? "STAFF entfernen" : "Zu STAFF ernennen";
}


export default function UserManagement() {
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [unauthenticated, setUnauthenticated] = useState(false);
  const [error, setError] = useState("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  useEffect(() => {
    const token = readSession();
    if (!token) {
      setUnauthenticated(true);
      setLoading(false);
      return;
    }

    let active = true;
    async function load(sessionToken: string) {
      try {
        const loaded = await listUsers(sessionToken);
        if (active) setUsers(loaded);
      } catch (error_) {
        if (active) setError(errorMessage(error_));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load(token);
    return () => { active = false; };
  }, []);

  async function toggleStaff(user: ManagedUser) {
    const token = readSession();
    if (!token) {
      setUnauthenticated(true);
      return;
    }
    const isStaff = user.roles.includes("STAFF");
    const nextRoles = isStaff
      ? user.roles.filter(role => role !== "STAFF")
      : [...user.roles, "STAFF"];
    const normalizedRoles = nextRoles.length > 0 ? nextRoles : ["USER"];

    setError("");
    setUpdatingId(user.id);
    try {
      const updated = await updateUserRoles(token, user.id, normalizedRoles);
      setUsers(current => current.map(item => item.id === updated.id ? updated : item));
    } catch (error_) {
      setError(errorMessage(error_));
    } finally {
      setUpdatingId(null);
    }
  }

  if (loading) {
    return <p><output>Benutzerliste wird geladen …</output></p>;
  }

  if (unauthenticated) {
    return (
      <p className="notice">
        Bitte melde dich zuerst als Administrator an. <Link href="/anmeldung/">Zur Anmeldung</Link>
      </p>
    );
  }

  return (
    <section aria-label="Benutzerverwaltung">
      {error && <p className="error" role="alert">{error}</p>}
      {users.length === 0 ? (
        <p>Keine verifizierten Benutzer gefunden.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>E-Mail</th>
              <th>Rollen</th>
              <th>Aktion</th>
            </tr>
          </thead>
          <tbody>
            {users.map(user => {
              const isStaff = user.roles.includes("STAFF");
              const busy = updatingId === user.id;
              return (
                <tr key={user.id}>
                  <td>{user.name}</td>
                  <td>{user.email}</td>
                  <td>{user.roles.join(", ")}</td>
                  <td>
                    <button type="button" disabled={busy} onClick={() => void toggleStaff(user)}>
                      {getTextForStaffButton(busy, isStaff)}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}
