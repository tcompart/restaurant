import assert from "node:assert/strict";
import {mkdir, mkdtemp, readFile, rm, writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {after, test} from "node:test";
import {transformSync} from "@swc/core";

const require = createRequire(import.meta.url);
const root = path.resolve(new URL("..", import.meta.url).pathname);
const outDir = await mkdtemp(path.join(root, "cache", "component-test-"));

after(() => rm(outDir, {recursive: true, force: true}));

async function compile(relative) {
  const source = await readFile(path.join(root, relative), "utf8");
  const {code} = transformSync(source, {
    filename: relative,
    jsc: {
      parser: {syntax: "typescript", tsx: true},
      transform: {react: {runtime: "automatic"}},
      target: "es2022"
    },
    module: {type: "es6"}
  });
  const rewritten = code
    .replace(/from "(\.[^"]+)"/g, (match, specifier) => {
      const resolved = path.resolve(path.dirname(path.join(root, relative)), specifier);
      const base = path.join(outDir, path.relative(root, resolved)).replace(/\.tsx?$/, "");
      return `from "${pathToFileURL(base + ".mjs").href}"`;
    })
    .replace(/from "(qrcode\.react)"/g, () => `from "${pathToFileURL(path.join(root, "node_modules/qrcode.react/lib/esm/index.js")).href}"`)
    .replace(/from "(react[^"]*)"/g, (match, specifier) => `from "${pathToFileURL(require.resolve(specifier)).href}"`);
  const target = path.join(outDir, relative.replace(/\.tsx?$/, ".mjs"));
  await mkdir(path.dirname(target), {recursive: true});
  await writeFile(target, rewritten);
  return target;
}

async function load(relative, dependencies = []) {
  for (const dependency of dependencies) await compile(dependency);
  return import(pathToFileURL(await compile(relative)).href);
}

const React = await import(pathToFileURL(require.resolve("react")).href);
const {renderToStaticMarkup} = await import(pathToFileURL(require.resolve("react-dom/server")).href);

test("the two-factor step offers SMS first with an accessible code input", async () => {
  const {default: TwoFactorStep} = await load("app/components/two-factor-step.tsx", [
    "lib/two-factor.ts",
    "lib/auth.ts",
    "lib/form-data.ts"
  ]);
  const html = renderToStaticMarkup(React.createElement(TwoFactorStep, {
    methods: ["sms", "totp", "backup"],
    submitLabel: "Anmeldung bestätigen",
    busyLabel: "Wird geprüft …",
    onSendSms: async () => {},
    onSubmit: async () => {}
  }));
  assert.match(html, /Bestätigungsmethode/);
  assert.match(html, /SMS an meine Telefonnummer/);
  assert.match(html, /Authenticator-App \(TOTP\)/);
  assert.match(html, /Backup-Code/);
  assert.match(html, /<input[^>]*type="radio"[^>]*checked=""[^>]*value="sms"/);
  assert.match(html, /Code per SMS senden/);
  assert.match(html, /autoComplete="one-time-code"|autocomplete="one-time-code"/);
  assert.match(html, /inputMode="numeric"|inputmode="numeric"/);
  assert.match(html, /Anmeldung bestätigen/);
  assert.doesNotMatch(html, /Passwort wurde geändert/);
});

test("the two-factor step hides the SMS button when SMS is not available", async () => {
  const {default: TwoFactorStep} = await load("app/components/two-factor-step.tsx", [
    "lib/two-factor.ts",
    "lib/auth.ts",
    "lib/form-data.ts"
  ]);
  const html = renderToStaticMarkup(React.createElement(TwoFactorStep, {
    methods: ["totp", "backup"],
    submitLabel: "Anmeldung bestätigen",
    busyLabel: "Wird geprüft …",
    onSubmit: async () => {}
  }));
  assert.doesNotMatch(html, /Code per SMS senden/);
  assert.match(html, /<input[^>]*type="radio"[^>]*checked=""[^>]*value="totp"/);
});

test("the password reset form does not claim success before the second factor", async () => {
  const source = await readFile(path.join(root, "app/passwort-zuruecksetzen/password-reset-form.tsx"), "utf8");
  assert.match(source, /result\.twoFactorRequired/);
  assert.match(source, /resetPasswordWithTwoFactor/);
  assert.match(source, /Dein Passwort wurde noch nicht geändert/);
  const successIndex = source.indexOf("Dein Passwort wurde geändert.");
  const challengeIndex = source.indexOf("if (result.twoFactorRequired)");
  assert.ok(challengeIndex > 0 && challengeIndex < successIndex);
  assert.doesNotMatch(source, /localStorage|sessionStorage/);
});

test("the login form continues to the second factor instead of storing a missing token", async () => {
  const source = await readFile(path.join(root, "app/anmeldung/login-form.tsx"), "utf8");
  assert.match(source, /isTwoFactorChallenge\(result\)/);
  assert.match(source, /completeLoginTwoFactor/);
  assert.match(source, /requestLoginSmsCode/);
});

test("the authenticator setup shows an accessible QR code, a grouped secret and a copy button", async () => {
  const {default: TotpSetupDetails} = await load("app/sicherheit/totp-setup-details.tsx");
  const {QRCodeSVG} = require("qrcode.react");
  const secret = "JBSWY3DPEHPK3PXPAB";
  const otpauthUri = `otpauth://totp/Restaurant:user@example.com?secret=${secret}&issuer=Restaurant`;
  const html = renderToStaticMarkup(React.createElement(TotpSetupDetails, {
    setup: {secret, otpauthUri}
  }));
  const expectedQr = renderToStaticMarkup(React.createElement(QRCodeSVG, {
    value: otpauthUri,
    size: 220,
    marginSize: 4,
    title: "QR-Code zum Einrichten der Authenticator-App",
    "aria-label": "QR-Code zum Einrichten der Authenticator-App"
  }));
  assert.ok(html.includes(expectedQr), "QR code encodes the otpauth URI");
  assert.match(html, /<svg[^>]*role="img"/);
  assert.match(html, /<title>QR-Code zum Einrichten der Authenticator-App<\/title>/);
  assert.match(html, /<code class="token totp-secret" aria-label="[^"]+">JBSW Y3DP EHPK 3PXP AB<\/code>/);
  assert.match(html, /<button type="button" class="secondary">Kopieren<\/button>/);
  assert.ok(html.indexOf("<svg") < html.indexOf("JBSW Y3DP"));
  assert.match(html, /href="otpauth:\/\/totp\/Restaurant:[^"]+">In der Authenticator-App öffnen<\/a>/);

  const settings = await readFile(path.join(root, "app/sicherheit/security-settings.tsx"), "utf8");
  assert.match(settings, /<TotpSetupDetails key=\{setup\.otpauthUri} setup=\{setup}/);
});
