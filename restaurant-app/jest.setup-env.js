const {readFileSync} = require("node:fs");
const {parseEnv} = require("node:util");

const variables = parseEnv(readFileSync("config/env.LOCAL", "utf8"));
for (const [name, value] of Object.entries(variables)) {
    if (process.env[name] === undefined) {
        process.env[name] = value;
    }
}
