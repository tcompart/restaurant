import assert from "node:assert/strict";
import {afterEach, test} from "node:test";
import {
  AuthRequestError,
  completeLoginTwoFactor,
  confirmPhoneVerification,
  confirmTotpSetup,
  disableTotp,
  errorMessage,
  getTwoFactorStatus,
  login,
  regenerateBackupCodes,
  requestLoginSmsCode,
  requestPasswordResetSmsCode,
  requestPhoneVerification,
  resetPassword,
  resetPasswordWithTwoFactor,
  startTotpSetup
} from "../lib/auth.ts";
import {
  cooldownAfterError,
  defaultMethod,
  statusMethods,
  twoFactorErrorMessage
} from "../lib/two-factor.ts";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const user = {id: "1", name: "Alex", roles: ["USER"]};
const challenge = {twoFactorRequired: true, challengeToken: "challenge-token", methods: ["sms", "totp", "backup"]};

function recordFetch(responder) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url, options});
    return responder(calls.length, url, options);
  };
  return calls;
}

test("login returns the session when no second factor is required", async () => {
  recordFetch(() => Response.json({token: "session-token", user}));
  const result = await login("alex@example.com", "test-password");
  assert.equal(result.twoFactorRequired, undefined);
  assert.equal(result.token, "session-token");
});

test("login returns the two-factor challenge instead of failing response validation", async () => {
  const calls = recordFetch(() => Response.json(challenge));
  const result = await login("alex@example.com", "test-password");
  assert.deepEqual(result, challenge);
  assert.match(calls[0].url, /\/auth\/login$/);
});

test("login rejects a malformed two-factor challenge", async () => {
  for (const body of [
    {twoFactorRequired: true, methods: ["sms"]},
    {twoFactorRequired: true, challengeToken: "x", methods: []},
    {twoFactorRequired: true, challengeToken: "x", methods: ["email"]},
    {twoFactorRequired: true, challengeToken: "", methods: ["sms"]}
  ]) {
    globalThis.fetch = async () => Response.json(body);
    await assert.rejects(() => login("alex@example.com", "test-password"), /Ungültige Antwort/);
  }
});

test("login two-factor endpoints send and verify the challenge", async () => {
  const calls = recordFetch(count => count === 1
    ? Response.json({message: "sent"}, {status: 202})
    : Response.json({token: "session-token", user}));
  assert.equal(await requestLoginSmsCode("challenge-token"), undefined);
  const result = await completeLoginTwoFactor("challenge-token", "123456", "sms");
  assert.equal(result.token, "session-token");
  assert.match(calls[0].url, /\/auth\/login\/2fa\/sms$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), {challengeToken: "challenge-token"});
  assert.match(calls[1].url, /\/auth\/login\/2fa$/);
  assert.deepEqual(JSON.parse(calls[1].options.body), {challengeToken: "challenge-token", code: "123456", method: "sms"});

  const withoutMethod = recordFetch(() => Response.json({token: "session-token", user}));
  await completeLoginTwoFactor("challenge-token", "123456");
  assert.deepEqual(JSON.parse(withoutMethod[0].options.body), {challengeToken: "challenge-token", code: "123456"});
});

test("password reset confirm distinguishes completion from a two-factor challenge", async () => {
  globalThis.fetch = async () => new Response(null, {status: 204});
  assert.deepEqual(await resetPassword("reset-code", "new-password"), {twoFactorRequired: false});

  globalThis.fetch = async () => Response.json(challenge);
  assert.deepEqual(await resetPassword("reset-code", "new-password"), challenge);
});

test("password reset confirm does not report success for an unexpected 200 response", async () => {
  for (const body of [{message: "ok"}, {}, {twoFactorRequired: false}]) {
    globalThis.fetch = async () => Response.json(body);
    await assert.rejects(() => resetPassword("reset-code", "new-password"), /Ungültige Antwort/);
  }
});

test("password reset two-factor endpoints keep the reset token and password with the challenge", async () => {
  const calls = recordFetch(() => new Response(null, {status: 204}));
  globalThis.fetch = async (url, options) => {
    calls.push({url, options});
    return calls.length === 1 ? Response.json({message: "sent"}, {status: 202}) : new Response(null, {status: 204});
  };
  await requestPasswordResetSmsCode("challenge-token", "reset-code");
  assert.equal(await resetPasswordWithTwoFactor("challenge-token", "reset-code", "new-password", "123456", "totp"), undefined);
  assert.match(calls[0].url, /\/auth\/password-reset\/2fa\/sms$/);
  assert.deepEqual(JSON.parse(calls[0].options.body), {challengeToken: "challenge-token", resetToken: "reset-code"});
  assert.match(calls[1].url, /\/auth\/password-reset\/confirm\/2fa$/);
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    challengeToken: "challenge-token", resetToken: "reset-code", password: "new-password", code: "123456", method: "totp"
  });
});

test("password reset two-factor confirmation rejects a challenge response instead of treating it as success", async () => {
  globalThis.fetch = async () => Response.json(challenge);
  await assert.rejects(
    () => resetPasswordWithTwoFactor("challenge-token", "reset-code", "new-password", "123456"),
    /Ungültige Antwort/
  );
});

test("phone verification and two-factor settings use the authenticated endpoints", async () => {
  const calls = recordFetch((count, url) => {
    if (url.endsWith("/auth/phone/verification/confirm")) {
      return Response.json({user, phoneVerified: true, backupCodes: ["111-222-333"]});
    }
    if (url.endsWith("/auth/2fa") ) return Response.json({
      phoneVerified: true, totpEnabled: false, smsEnabled: true, twoFactorEnabled: true, backupCodesRemaining: 10
    });
    if (url.endsWith("/totp/setup")) return Response.json({secret: "ABC", otpauthUri: "otpauth://totp/Restaurant"});
    if (url.endsWith("/totp/confirm")) return Response.json({});
    if (url.endsWith("/backup-codes")) return Response.json({backupCodes: ["444-555-666"]});
    return new Response(null, {status: url.endsWith("/auth/2fa") ? 204 : 202});
  });

  await requestPhoneVerification("login-token");
  const phone = await confirmPhoneVerification("login-token", "123456");
  assert.deepEqual(phone.backupCodes, ["111-222-333"]);
  const status = await getTwoFactorStatus("login-token");
  assert.equal(status.smsEnabled, true);
  assert.deepEqual(await startTotpSetup("login-token"), {secret: "ABC", otpauthUri: "otpauth://totp/Restaurant"});
  assert.equal(await confirmTotpSetup("login-token", "123456"), undefined);
  assert.deepEqual(await regenerateBackupCodes("login-token", "pw", "123456", "sms"), ["444-555-666"]);
  await disableTotp("login-token", "pw", "123456", "backup");

  assert.deepEqual(calls.map(call => [call.options.method, new URL(call.url, "http://x").pathname]), [
    ["POST", "/auth/phone/verification"],
    ["POST", "/auth/phone/verification/confirm"],
    ["GET", "/auth/2fa"],
    ["POST", "/auth/2fa/totp/setup"],
    ["POST", "/auth/2fa/totp/confirm"],
    ["POST", "/auth/2fa/backup-codes"],
    ["DELETE", "/auth/2fa"]
  ]);
  for (const call of calls) assert.equal(call.options.headers.Authorization, "Bearer login-token");
  assert.deepEqual(JSON.parse(calls[6].options.body), {password: "pw", code: "123456", method: "backup"});
});

test("captures Retry-After on rate limited responses", async () => {
  globalThis.fetch = async () => Response.json({message: "slow down"}, {status: 429, headers: {"Retry-After": "42"}});
  await assert.rejects(() => requestLoginSmsCode("challenge-token"), error =>
    error instanceof AuthRequestError && error.status === 429 && error.retryAfterSeconds === 42);
  assert.equal(errorMessage(new AuthRequestError(429)), "Zu viele Anfragen. Bitte warte einen Moment und versuche es erneut.");
});

test("two-factor helpers choose SMS by default and explain 429 and 503", () => {
  assert.equal(defaultMethod(["sms", "totp", "backup"]), "sms");
  assert.equal(defaultMethod(["totp", "backup"]), "totp");
  assert.deepEqual(statusMethods({
    phoneVerified: true, totpEnabled: true, smsEnabled: true, twoFactorEnabled: true, backupCodesRemaining: 3
  }), ["sms", "totp", "backup"]);
  assert.deepEqual(statusMethods({
    phoneVerified: false, totpEnabled: true, smsEnabled: false, twoFactorEnabled: true, backupCodesRemaining: 0
  }), ["totp"]);

  assert.match(twoFactorErrorMessage(new AuthRequestError(429), "sms"), /Zu viele Anfragen/);
  assert.match(twoFactorErrorMessage(new AuthRequestError(429, 30), "sms"), /30 Sekunden/);
  assert.match(twoFactorErrorMessage(new AuthRequestError(503), "sms"), /SMS-Versand ist derzeit nicht verfügbar/);
  assert.match(twoFactorErrorMessage(new AuthRequestError(401), "code"), /Code ist ungültig oder abgelaufen/);
  assert.match(twoFactorErrorMessage(new AuthRequestError(401), "sms"), /abgelaufen/);
  assert.equal(cooldownAfterError(new AuthRequestError(429)), 60);
  assert.equal(cooldownAfterError(new AuthRequestError(429, 15)), 15);
  assert.equal(cooldownAfterError(new AuthRequestError(503)), undefined);
});
