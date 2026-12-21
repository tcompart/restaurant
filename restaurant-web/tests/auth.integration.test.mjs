import assert from "node:assert/strict";
import test from "node:test";

const apiBase = process.env.RESTAURANT_AUTH_INTEGRATION_API;
const email = process.env.RESTAURANT_AUTH_INTEGRATION_EMAIL;

test("requests a verification email from the local backend",
  {skip: !apiBase || !email}, async () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = apiBase;
    const {register} = await import("../lib/auth.ts");

    const preflight = await fetch(`${apiBase}/auth/register`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type"
      }
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get("access-control-allow-origin"), "http://localhost:3000");

    await register("Integration Test", email);
  });
