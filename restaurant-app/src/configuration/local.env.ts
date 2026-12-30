import {existsSync} from "node:fs";

const LOCAL_ENV_FILE = ".env";

if (existsSync(LOCAL_ENV_FILE)) {
    process.loadEnvFile(LOCAL_ENV_FILE);
}
