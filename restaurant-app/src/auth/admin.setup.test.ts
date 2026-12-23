import {randomBytes} from "node:crypto";
import {NextFunction, Request} from "express";
import {
    ADMIN_SETUP_LIFETIME_MS,
    AdminSetupStore,
    bootstrapAdminSetup
} from "./admin.setup";
import {InMemoryAuthenticationRepository} from "./auth.repository";
import {createKeyRingFromEnv, createSecurityCodec} from "./encryption/security";
import {AuthService, VerificationDelivery} from "./auth.service";
import {AuthController} from "./auth.controller";
import {
    AdminSetupUnavailableError,
    InvalidCredentialsError,
    InvalidTokenError
} from "./auth.errors";
import {promoteInitialAdminRoute, registerInitialAdminRoute} from "./auth.routes";
import {createResponse, sentJson} from "../http/http.test.fixture";
import {MailMessage} from "./notifier/notifier.types";

const JWT_SECRET = "test-jwt-secret-with-at-least-32-bytes";
const SETUP_PAGE_URL = "http://localhost:3000/admin-setup/";
const VERIFY_PAGE_URL = "http://localhost:3000/verifizierung/";

function createTestCodec() {
    const key = randomBytes(32).toString("base64url");
    return createSecurityCodec(createKeyRingFromEnv({
        ACTIVE_KEY_ID: "v1",
        APP_MASTER_KEYS: `v1:${key}`
    }));
}

function tokenFromUrl(url: string): string {
    const hash = new URL(url).hash.replace(/^#/, "");
    return new URLSearchParams(hash).get("token") ?? "";
}

function extractEmailVerificationToken(email: MailMessage): string {
    const match = /Bestätigungscode:\s*(\S+)/.exec(email.text);
    return match?.[1] ?? "";
}

describe("initial admin setup", () => {
    describe("AdminSetupStore", () => {
        test("issues a setup URL with a token valid for 30 minutes", () => {
            const store = new AdminSetupStore();
            const issuedAt = new Date("2030-01-01T12:00:00.000Z");

            const url = store.issue(SETUP_PAGE_URL, issuedAt);
            const token = tokenFromUrl(url);

            expect(url.startsWith(`${SETUP_PAGE_URL}#token=`)).toBe(true);
            expect(store.isValid(token, new Date(issuedAt.getTime() + ADMIN_SETUP_LIFETIME_MS - 1))).toBe(true);
        });

        test("rejects a token once 30 minutes have elapsed", () => {
            const store = new AdminSetupStore();
            const issuedAt = new Date("2030-01-01T12:00:00.000Z");
            const token = tokenFromUrl(store.issue(SETUP_PAGE_URL, issuedAt));

            expect(store.isValid(token, new Date(issuedAt.getTime() + ADMIN_SETUP_LIFETIME_MS))).toBe(false);
        });

        test("consumes a valid token only once", () => {
            const store = new AdminSetupStore();
            const token = tokenFromUrl(store.issue(SETUP_PAGE_URL));

            expect(store.consume(token)).toBe(true);
            expect(store.consume(token)).toBe(false);
        });

        test("rejects an unknown token", () => {
            const store = new AdminSetupStore();
            store.issue(SETUP_PAGE_URL);

            expect(store.isValid("wrong-token")).toBe(false);
        });
    });

    describe("bootstrapAdminSetup", () => {
        test("logs a setup URL when no verified admin exists", async () => {
            const repository = new InMemoryAuthenticationRepository();
            const store = new AdminSetupStore();
            const logs: string[] = [];

            const url = await bootstrapAdminSetup(repository, store, SETUP_PAGE_URL, message => logs.push(message));

            expect(url).toEqual(expect.stringContaining(`${SETUP_PAGE_URL}#token=`));
            expect(logs).toHaveLength(1);
            expect(logs[0]).toContain(url!);
        });

        test("clears pending tokens and logs nothing when an admin already exists", async () => {
            const repository = new InMemoryAuthenticationRepository();
            const store = new AdminSetupStore();
            const oldToken = tokenFromUrl(store.issue(SETUP_PAGE_URL));
            const pending = await repository.createPendingUserWithToken(
                {name: "Admin", emailEnc: "enc", emailHash: "hash"},
                "verify-hash",
                new Date("2030-01-02T00:00:00Z"),
                ["ADMIN"]
            );
            await repository.completeRegistration("verify-hash", new Date("2030-01-01T00:00:00Z"), {
                phoneEnc: "enc-phone",
                phoneHash: "phone-hash",
                phoneHashCandidates: ["phone-hash"],
                passwordHash: "pw-hash"
            });
            expect(pending.roles).toContain("ADMIN");
            const logs: string[] = [];

            const url = await bootstrapAdminSetup(repository, store, SETUP_PAGE_URL, message => logs.push(message));

            expect(url).toBeNull();
            expect(logs).toHaveLength(0);
            expect(store.isValid(oldToken)).toBe(false);
        });
    });

    describe("AuthService initial admin setup", () => {
        let repository: InMemoryAuthenticationRepository;
        let store: AdminSetupStore;
        let sentEmails: MailMessage[];
        let service: AuthService;
        let setupToken: string;

        beforeEach(() => {
            repository = new InMemoryAuthenticationRepository();
            store = new AdminSetupStore();
            sentEmails = [];
            const delivery: VerificationDelivery = {
                pageUrl: VERIFY_PAGE_URL,
                notifier: {
                    sendVerificationEmail: async email => {
                        sentEmails.push(email);
                    }
                }
            };
            service = new AuthService(repository, createTestCodec(), JWT_SECRET, () => delivery, store);
            setupToken = tokenFromUrl(store.issue(SETUP_PAGE_URL));
        });

        async function registerAndVerifyUser(name: string, email: string, phone: string, password: string) {
            await service.register({name, email});
            const verificationToken = extractEmailVerificationToken(sentEmails[sentEmails.length - 1]!);
            return service.completeRegistration({verificationToken, phone, password});
        }

        test("creates a pending ADMIN user that becomes a verified ADMIN after email verification", async () => {
            const pending = await service.registerInitialAdmin({
                setupToken,
                name: "First Admin",
                email: "admin@example.com"
            });

            expect(pending.user.roles).toEqual(["ADMIN"]);
            expect(sentEmails).toHaveLength(1);

            const verificationToken = extractEmailVerificationToken(sentEmails[0]!);
            const completed = await service.completeRegistration({
                verificationToken,
                phone: "+491701234567",
                password: "StrongPassword123!"
            });

            expect(completed.user.roles).toEqual(["ADMIN"]);
            await expect(service.verifyToken(completed.token)).resolves.toMatchObject({roles: ["ADMIN"]});
            await expect(repository.hasAdmin()).resolves.toBe(true);
        });

        test("consumes the setup token after starting admin registration", async () => {
            await service.registerInitialAdmin({
                setupToken,
                name: "First Admin",
                email: "admin@example.com"
            });

            await expect(service.registerInitialAdmin({
                setupToken,
                name: "Second Admin",
                email: "second@example.com"
            })).rejects.toBeInstanceOf(InvalidTokenError);
        });

        test("does not consume the setup token when registration input is invalid", async () => {
            await expect(service.registerInitialAdmin({
                setupToken,
                name: "First Admin",
                email: "not-an-email"
            })).rejects.toThrow();

            expect(store.isValid(setupToken)).toBe(true);
        });

        test("promotes an existing verified user to ADMIN after credential check", async () => {
            await registerAndVerifyUser("Existing User", "existing@example.com", "+491701234567", "Secret123!");

            const promoted = await service.promoteInitialAdmin({
                setupToken,
                email: "existing@example.com",
                password: "Secret123!"
            });

            expect(promoted.user.roles).toEqual(["USER", "ADMIN"]);
            await expect(service.verifyToken(promoted.token)).resolves.toMatchObject({roles: ["USER", "ADMIN"]});
            expect(store.isValid(setupToken)).toBe(false);
        });

        test("rejects wrong credentials during promotion without consuming the setup token", async () => {
            await registerAndVerifyUser("Existing User", "existing@example.com", "+491701234567", "Secret123!");

            await expect(service.promoteInitialAdmin({
                setupToken,
                email: "existing@example.com",
                password: "WrongPassword"
            })).rejects.toBeInstanceOf(InvalidCredentialsError);

            expect(store.isValid(setupToken)).toBe(true);
        });

        test("rejects setup once a verified admin already exists", async () => {
            await registerAndVerifyUser("Existing User", "existing@example.com", "+491701234567", "Secret123!");
            await service.promoteInitialAdmin({
                setupToken,
                email: "existing@example.com",
                password: "Secret123!"
            });
            const secondToken = tokenFromUrl(store.issue(SETUP_PAGE_URL));

            await expect(service.registerInitialAdmin({
                setupToken: secondToken,
                name: "Another Admin",
                email: "another@example.com"
            })).rejects.toBeInstanceOf(AdminSetupUnavailableError);
        });
    });

    describe("initial admin setup routes", () => {
        const next: NextFunction = jest.fn();

        test("register route returns 201 for valid request", async () => {
            const repository = new InMemoryAuthenticationRepository();
            const store = new AdminSetupStore();
            const token = tokenFromUrl(store.issue(SETUP_PAGE_URL));
            const delivery: VerificationDelivery = {
                pageUrl: VERIFY_PAGE_URL,
                notifier: {sendVerificationEmail: async () => undefined}
            };
            const controller = new AuthController(new AuthService(repository, createTestCodec(), JWT_SECRET, () => delivery, store));
            const res = createResponse();

            await registerInitialAdminRoute(() => controller)(
                {body: {setupToken: token, name: "Admin", email: "admin@example.com"}} as Request,
                res,
                next
            );

            expect(res.status).toHaveBeenCalledWith(201);
            expect(sentJson(res).user).toMatchObject({name: "Admin", roles: ["ADMIN"], is_verified: false});
        });

        test("register route returns 400 when required fields are missing", async () => {
            const res = createResponse();

            await registerInitialAdminRoute()(
                {body: {name: "Admin"}} as Request,
                res,
                next
            );

            expect(res.status).toHaveBeenCalledWith(400);
        });

        test("promote route returns 400 when required fields are missing", async () => {
            const res = createResponse();

            await promoteInitialAdminRoute()(
                {body: {email: "admin@example.com"}} as Request,
                res,
                next
            );

            expect(res.status).toHaveBeenCalledWith(400);
        });
    });
});
