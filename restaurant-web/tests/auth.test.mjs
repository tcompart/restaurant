import assert from "node:assert/strict";
import {afterEach, test} from "node:test";
import {AuthRequestError, completeRegistration, errorMessage, login, register, verifySession} from "../lib/auth.ts";
import {InvalidFormDataError} from "../lib/form-data.ts";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test("sends registration and completion using the backend contract", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url, options});
    return Response.json(calls.length === 1
      ? {user: {id: "1"}}
      : {token: "session-token", user: {id: "1", name: "Alex", roles: ["USER"]}});
  };
  assert.equal(await register("Alex", "alex@example.com"), undefined);
  const result = await completeRegistration("test-code", "+49123456789", "test-password");
  assert.equal(result.user.name, "Alex");
  assert.match(calls[0].url, /\/auth\/register$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), {name: "Alex", email: "alex@example.com"});
  assert.match(calls[1].url, /\/auth\/verify$/);
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    verificationToken: "test-code", phone: "+49123456789", password: "test-password"
  });
});

test("logs in and verifies a session through the bearer endpoint", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url, options});
    return Response.json({token: "session-token", user: {id: "1", name: "Alex", roles: ["USER"]}});
  };
  const result = await login("alex@example.com", "test-password");
  assert.equal((await verifySession(result.token)).id, "1");
  assert.match(calls[0].url, /\/auth\/login$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), {email: "alex@example.com", password: "test-password"});
  assert.equal(calls[1].options.headers.Authorization, "Bearer session-token");
  assert.equal(calls[1].options.method, "GET");
});

test("surfaces API errors and invalid responses", async () => {
  globalThis.fetch = async () => Response.json({message: "invalid"}, {status: 401});
  await assert.rejects(() => login("x@example.com", "wrong"), error => error instanceof AuthRequestError && error.status === 401);
  globalThis.fetch = async () => Response.json({token: "x", user: {id: "1"}});
  await assert.rejects(() => login("x@example.com", "wrong"), /Ungültige Antwort/);
});

test("provides appropriate messages for authentication and form errors", () => {
  const cases = [
    [new InvalidFormDataError(), "Bitte überprüfe deine Angaben."],
    [new AuthRequestError(400), "Bitte überprüfe deine Angaben."],
    [new AuthRequestError(401), "Die Zugangsdaten oder der Bestätigungscode sind ungültig oder abgelaufen."],
    [new AuthRequestError(409), "Für diese Kontaktdaten besteht bereits ein Konto."],
    [new AuthRequestError(503), "Die Registrierung ist derzeit nicht verfügbar."],
    [new AuthRequestError(500), "Der Authentifizierungsdienst ist nicht erreichbar oder hat eine ungültige Antwort gesendet."],
    [new Error("unexpected"), "Der Authentifizierungsdienst ist nicht erreichbar oder hat eine ungültige Antwort gesendet."],
    [null, "Der Authentifizierungsdienst ist nicht erreichbar oder hat eine ungültige Antwort gesendet."]
  ];
  for (const [error, expected] of cases) {
    assert.equal(errorMessage(error), expected);
  }
});
