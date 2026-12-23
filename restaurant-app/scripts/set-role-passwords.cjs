// Sets the passwords of the DB roles auth_service and reservation_service.
// The passwords are taken from AUTH_DATABASE_URL and RESERVATION_DATABASE_URL,
// the connection uses the admin DATABASE_URL.
const {Client} = require("pg");

const roles = [
    {role: "auth_service", variable: "AUTH_DATABASE_URL"},
    {role: "reservation_service", variable: "RESERVATION_DATABASE_URL"},
];

async function main() {
    const adminUrl = process.env.DATABASE_URL;
    if (!adminUrl) {
        throw new Error("DATABASE_URL must be set");
    }
    const client = new Client({connectionString: adminUrl});
    await client.connect();
    try {
        for (const {role, variable} of roles) {
            const value = process.env[variable];
            if (!value) {
                throw new Error(`${variable} must be set`);
            }
            const url = new URL(value);
            if (decodeURIComponent(url.username) !== role) {
                throw new Error(`${variable} must use the user ${role}`);
            }
            const password = decodeURIComponent(url.password);
            if (!password) {
                throw new Error(`${variable} must contain a password`);
            }
            const {rows} = await client.query("SELECT format('ALTER ROLE %I PASSWORD %L', $1::text, $2::text) AS sql", [role, password]);
            await client.query(rows[0].sql);
            console.log(`Password set for role ${role}`);
        }
    } finally {
        await client.end();
    }
}

main().catch(error => {
    console.error(error.message);
    process.exit(1);
});
