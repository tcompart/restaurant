"use client";

import {useEffect, useState} from "react";
import {verifySession} from "../lib/auth";
import {clearSession, readSession} from "../lib/session";
import {sessionCheckErrorMessage} from "../lib/session-status";

export default function SessionStatus() {
  const [message, setMessage] = useState("");
  const [authenticated, setAuthenticated] = useState(false);

  useEffect(() => {
    let active = true;
    async function checkSession() {
      try {
        const token = readSession();
        if (!token) return;
        const user = await verifySession(token);
        if (active) {
          setMessage(`Angemeldet als ${user.name}.`);
          setAuthenticated(true);
        }
      } catch (error) {
        if (!active) return;
        setMessage(sessionCheckErrorMessage(error));
      }
    }
    void checkSession();
    return () => { active = false; };
  }, []);

  function logout() {
    try {
      clearSession();
    } catch {
      setMessage("Die Anmeldung konnte nicht aus dem Browser entfernt werden.");
      return;
    }
    setAuthenticated(false);
    setMessage("Du bist abgemeldet.");
  }

  return (
    <div>
      {message && <p><output>{message}</output></p>}
      {authenticated && <button className="logout" type="button" onClick={logout}>Abmelden</button>}
    </div>
  );
}
