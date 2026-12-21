import assert from "node:assert/strict";
import {afterEach, test} from "node:test";
import {AuthRequestError} from "../lib/auth.ts";
import {sessionCheckErrorMessage} from "../lib/session-status.ts";

const originalSessionStorage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");

afterEach(() => {
  if (originalSessionStorage) Object.defineProperty(globalThis, "sessionStorage", originalSessionStorage);
  else delete globalThis.sessionStorage;
});

test("clears an expired session and reports that the user should sign in again", () => {
  const removed = [];
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {removeItem: key => removed.push(key)}
  });

  assert.equal(sessionCheckErrorMessage(new AuthRequestError(401)), "Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.");
  assert.deepEqual(removed, ["restaurant.auth.token"]);
});

test("reports when an expired session cannot be removed", () => {
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {removeItem: () => { throw new Error("storage unavailable"); }}
  });

  assert.equal(sessionCheckErrorMessage(new AuthRequestError(401)), "Die abgelaufene Anmeldung konnte nicht aus dem Browser entfernt werden.");
});

test("does not clear the session for other errors", () => {
  let removed = false;
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {removeItem: () => { removed = true; }}
  });

  for (const error of [new AuthRequestError(500), new Error("network error")]) {
    assert.equal(sessionCheckErrorMessage(error), "Deine Anmeldung konnte nicht überprüft werden.");
  }
  assert.equal(removed, false);
});
