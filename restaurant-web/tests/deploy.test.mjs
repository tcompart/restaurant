import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {test} from "node:test";

const script = fileURLToPath(new URL("../scripts/deploy-ftps.sh", import.meta.url));

test("deployment validates the export and configures verified FTPS synchronization", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "restaurant-deploy-test-"));
  try {
    mkdirSync(path.join(dir, "bin"));
    const argsFile = path.join(dir, "lftp-args");
    const executable = path.join(dir, "bin/lftp");
    writeFileSync(executable, '#!/bin/sh\nprintf "%s\\n" "$@" > "$TEST_LFTP_ARGS"\n', {mode: 0o700});
    const env = {
      ...process.env,
      PATH: `${path.join(dir, "bin")}:${process.env.PATH}`,
      FTPS_HOST: "ftp.example.test",
      FTPS_USER: "deploy@example.test",
      LFTP_PASSWORD: "test-password",
      TEST_LFTP_ARGS: argsFile
    };
    const run = overrides => spawnSync("bash", [script], {cwd: dir, env: {...env, ...overrides}, encoding: "utf8"});

    assert.notEqual(run({LFTP_PASSWORD: ""}).status, 0);
    assert.notEqual(run({}).status, 0);
    for (const file of ["index.html", "anmeldung/index.html", "registrierung/index.html", "verifizierung/index.html"]) {
      const target = path.join(dir, "out", file);
      mkdirSync(path.dirname(target), {recursive: true});
      writeFileSync(target, "<html lang='de'></html>");
    }
    mkdirSync(path.join(dir, "out/_next/static"), {recursive: true});

    assert.notEqual(run({FTPS_HOST: 'example.test"; quit'}).status, 0);
    assert.notEqual(run({FTPS_USER: 'user"; quit'}).status, 0);
    const result = run({});
    assert.equal(result.status, 0, result.stderr);
    const args = readFileSync(argsFile, "utf8");
    assert.match(args, /^--norc\n-c\n/);
    assert.match(args, /set ftp:ssl-force yes/);
    assert.match(args, /set ftp:ssl-protect-data yes/);
    assert.match(args, /set ftp:list-options -a/);
    assert.match(args, /set ssl:verify-certificate yes/);
    assert.match(args, /open --env-password --user "deploy@example\.test" -p 21 "ftp\.example\.test"/);
    assert.match(args, /cd \/app\.nicoco\.de/);
    assert.match(args, /mirror --reverse --delete --transfer-all --no-perms out \./);
    assert.doesNotMatch(args, /test-password/);

    writeFileSync(executable, "#!/bin/sh\nexit 42\n", {mode: 0o700});
    assert.equal(run({}).status, 42);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
