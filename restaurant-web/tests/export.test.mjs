import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import test from "node:test";

test("the static export contains the room plan landing page", async () => {
  const html = await readFile(new URL("../out/index.html", import.meta.url), "utf8");

  assert.match(html, /<html lang="de"/);
  assert.match(html, /<h1>Raumplan<\/h1>/);
});
