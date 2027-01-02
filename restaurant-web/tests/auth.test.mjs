import assert from "node:assert/strict";
import {afterEach, test} from "node:test";
import {
  AuthRequestError,
  completeRegistration,
  errorMessage,
  listUsers,
  login,
  promoteInitialAdmin,
  register,
  registerInitialAdmin,
  requestPasswordReset,
  resetPassword,
  updateUserRoles,
  verifySession
} from "../lib/auth.ts";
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

test("requests a password reset and sets the new password using the backend contract", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url, options});
    return calls.length === 1
      ? Response.json({message: "accepted"}, {status: 202})
      : new Response(null, {status: 204});
  };
  assert.equal(await requestPasswordReset("alex@example.com"), undefined);
  assert.deepEqual(await resetPassword("reset-code", "new-password"), {twoFactorRequired: false});
  assert.match(calls[0].url, /\/auth\/password-reset$/);
  assert.equal(calls[0].options.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].options.body), {email: "alex@example.com"});
  assert.match(calls[1].url, /\/auth\/password-reset\/confirm$/);
  assert.deepEqual(JSON.parse(calls[1].options.body), {resetToken: "reset-code", password: "new-password"});
});

test("rejects an invalid reset code with the API status", async () => {
  globalThis.fetch = async () => Response.json({message: "invalid"}, {status: 401});
  await assert.rejects(() => resetPassword("used-code", "new-password"),
    error => error instanceof AuthRequestError && error.status === 401);
});

test("surfaces API errors and invalid responses", async () => {
  globalThis.fetch = async () => Response.json({message: "invalid"}, {status: 401});
  await assert.rejects(() => login("x@example.com", "wrong"), error => error instanceof AuthRequestError && error.status === 401);
  globalThis.fetch = async () => Response.json({token: "x", user: {id: "1"}});
  await assert.rejects(() => login("x@example.com", "wrong"), /Ungültige Antwort/);
});

test("sends initial admin registration and promotion using the backend contract", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url, options});
    return Response.json(calls.length === 1
      ? {user: {id: "admin-1"}}
      : {token: "admin-token", user: {id: "user-1", name: "Alex", roles: ["USER", "ADMIN"]}});
  };
  assert.equal(await registerInitialAdmin("setup-token", "Admin", "admin@example.com"), undefined);
  const result = await promoteInitialAdmin("setup-token", "alex@example.com", "secret");
  assert.deepEqual(result.user.roles, ["USER", "ADMIN"]);
  assert.match(calls[0].url, /\/auth\/admin\/setup\/register$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    setupToken: "setup-token", name: "Admin", email: "admin@example.com"
  });
  assert.match(calls[1].url, /\/auth\/admin\/setup\/promote$/);
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    setupToken: "setup-token", email: "alex@example.com", password: "secret"
  });
});

test("lists verified users and updates roles through admin endpoints", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url, options});
    return Response.json(calls.length === 1
      ? {users: [{id: "u1", name: "Bob", email: "bob@example.com", roles: ["USER"]}]}
      : {user: {id: "u1", name: "Bob", email: "bob@example.com", roles: ["USER", "STAFF"]}});
  };
  const users = await listUsers("admin-token");
  assert.equal(users.length, 1);
  assert.equal(users[0].email, "bob@example.com");
  const updated = await updateUserRoles("admin-token", "u1", ["USER", "STAFF"]);
  assert.deepEqual(updated.roles, ["USER", "STAFF"]);
  assert.match(calls[0].url, /\/admin\/users$/);
  assert.equal(calls[0].options.headers.Authorization, "Bearer admin-token");
  assert.match(calls[1].url, /\/admin\/users\/u1\/roles$/);
  assert.equal(calls[1].options.method, "PATCH");
  assert.deepEqual(JSON.parse(calls[1].options.body), {roles: ["USER", "STAFF"]});
});

test("provides appropriate messages for authentication and form errors", () => {
  const cases = [
    [new InvalidFormDataError(), "Bitte überprüfe deine Angaben."],
    [new AuthRequestError(400), "Bitte überprüfe deine Angaben."],
    [new AuthRequestError(401), "Die Zugangsdaten oder der Bestätigungscode sind ungültig oder abgelaufen."],
    [new AuthRequestError(403), "Du hast keine Berechtigung für diese Aktion."],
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
