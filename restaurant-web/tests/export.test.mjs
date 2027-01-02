import assert from "node:assert/strict";
import {readFile, readdir} from "node:fs/promises";
import path from "node:path";
import test from "node:test";

test("the static export contains the room plan landing page", async () => {
  const html = await readFile(new URL("../out/index.html", import.meta.url), "utf8");

  assert.match(html, /<html lang="de"/);
  assert.match(html, /<h1>Raumplan<\/h1>/);
  assert.match(html, /href="\/registrierung\/"/);
  assert.match(html, /href="\/verifizierung\/"/);
});

test("the registration page contains the registration form", async () => {
  const html = await readFile(new URL("../out/registrierung/index.html", import.meta.url), "utf8");

  assert.match(html, /<h1>Registrierung<\/h1>/);
  assert.match(html, /<form method="post"/);
  assert.doesNotMatch(html, /<fieldset disabled="">/);
  assert.match(html, /<input[^>]*id="name"/);
  assert.match(html, /<input[^>]*id="email"[^>]*type="email"/);
});

test("the verification page contains the required fields", async () => {
  const html = await readFile(new URL("../out/verifizierung/index.html", import.meta.url), "utf8");

  assert.match(html, /<h1>Verifikation<\/h1>/);
  assert.match(html, /<form method="post"/);
  assert.doesNotMatch(html, /<fieldset disabled="">/);
  assert.match(html, /<input[^>]*id="verification-code"/);
  assert.match(html, /<input[^>]*id="phone"/);
  assert.match(html, /<input[^>]*id="password"[^>]*type="password"/);
});

test("the login page contains the required fields", async () => {
  const html = await readFile(new URL("../out/anmeldung/index.html", import.meta.url), "utf8");

  assert.match(html, /<h1>Anmeldung<\/h1>/);
  assert.match(html, /<form method="post"/);
  assert.match(html, /<input[^>]*id="email"[^>]*type="email"/);
  assert.match(html, /<input[^>]*id="password"[^>]*type="password"/);
});

test("the login page links to the forgotten password page", async () => {
  const html = await readFile(new URL("../out/anmeldung/index.html", import.meta.url), "utf8");

  assert.match(html, /href="\/passwort-vergessen\/"/);
});

test("the forgotten password page asks for the email address", async () => {
  const html = await readFile(new URL("../out/passwort-vergessen/index.html", import.meta.url), "utf8");

  assert.match(html, /<h1>Passwort vergessen<\/h1>/);
  assert.match(html, /<form method="post"/);
  assert.match(html, /<input[^>]*id="email"[^>]*type="email"/);
});

test("the password reset page asks for the code and the new password", async () => {
  const html = await readFile(new URL("../out/passwort-zuruecksetzen/index.html", import.meta.url), "utf8");

  assert.match(html, /<h1>Neues Passwort<\/h1>/);
  assert.match(html, /<form method="post"/);
  assert.match(html, /<input[^>]*id="reset-code"/);
  assert.match(html, /<input[^>]*id="password"[^>]*type="password"/);
});

test("the admin setup page contains the setup form", async () => {
  const html = await readFile(new URL("../out/admin-setup/index.html", import.meta.url), "utf8");

  assert.match(html, /<h1>Admin-Einrichtung<\/h1>/);
  assert.match(html, /<form method="post"/);
  assert.match(html, /<input[^>]*id="setup-token"/);
  assert.match(html, /<input[^>]*id="name"/);
  assert.match(html, /<input[^>]*id="email"[^>]*type="email"/);
});

test("the admin page contains the user management heading", async () => {
  const html = await readFile(new URL("../out/admin/index.html", import.meta.url), "utf8");

  assert.match(html, /<h1>Admin-Bereich<\/h1>/);
});

test("the configured API URL is embedded in the exported frontend", {
  skip: !process.env.NEXT_PUBLIC_API_BASE_URL
}, async () => {
  const staticDir = new URL("../out/_next/static/", import.meta.url);
  const files = await readdir(staticDir, {recursive: true, withFileTypes: true});
  const scripts = files.filter(file => file.isFile() && file.name.endsWith(".js"));
  const contents = await Promise.all(scripts.map(file =>
    readFile(path.join(file.parentPath, file.name), "utf8")
  ));
  assert.ok(contents.some(content => content.includes(process.env.NEXT_PUBLIC_API_BASE_URL)));
});

test("the phone verification page is exported", async () => {
  const html = await readFile(new URL("../out/telefon-bestaetigen/index.html", import.meta.url), "utf8");

  assert.match(html, /<h1>Telefonnummer bestätigen<\/h1>/);
  assert.match(html, /Wird geladen/);
});

test("the security settings page is exported", async () => {
  const html = await readFile(new URL("../out/sicherheit/index.html", import.meta.url), "utf8");

  assert.match(html, /<h1>Sicherheit<\/h1>/);
});
