import {randomBytes} from "node:crypto";
import {NextFunction, Request} from "express";
import {InMemoryAuthenticationRepository} from "./auth.repository";
import {createKeyRingFromEnv, createSecurityCodec} from "./encryption/security";
import {AuthService} from "./auth.service";
import {AuthController} from "./auth.controller";
import {InvalidAuthRequestError, LastAdminRemovalError, UserNotFoundError} from "./auth.errors";
import {listUsersRoute, updateUserRolesRoute} from "./auth.routes";
import {createResponse, sentJson} from "../http/http.test.fixture";
import {UserRole} from "./user";

const JWT_SECRET = "test-jwt-secret-with-at-least-32-bytes";

function createTestCodec() {
    const key = randomBytes(32).toString("base64url");
    return createSecurityCodec(createKeyRingFromEnv({
        ACTIVE_KEY_ID: "v1",
        APP_MASTER_KEYS: `v1:${key}`
    }));
}

describe("admin user management", () => {
    let repository: InMemoryAuthenticationRepository;
    let service: AuthService;
    let controller: AuthController;
    const codec = createTestCodec();

    async function createVerifiedUser(name: string, email: string, phone: string, roles: UserRole[] = ["USER"]) {
        const {rawToken, tokenHash} = codec.verifyTokenCreate();
        await repository.createPendingUserWithToken(
            {name, emailEnc: codec.emailEnc(email), emailHash: codec.emailHash(email)},
            tokenHash,
            new Date(Date.now() + 60_000),
            roles
        );
        const result = await service.completeRegistration({
            verificationToken: rawToken,
            phone,
            password: "StrongPassword123!"
        });
        return result.user;
    }

    beforeEach(() => {
        repository = new InMemoryAuthenticationRepository();
        service = new AuthService(repository, codec, JWT_SECRET);
        controller = new AuthController(service);
    });

    describe("AuthService", () => {
        test("lists verified users with masked email addresses", async () => {
            const admin = await createVerifiedUser("Alice Admin", "alice@example.com", "+491701111111", ["ADMIN"]);
            const guest = await createVerifiedUser("Bob Guest", "b@example.com", "+491702222222", ["USER"]);
            await repository.createPendingUserWithToken(
                {name: "Pending Pete", emailEnc: codec.emailEnc("pete@example.com"), emailHash: codec.emailHash("pete@example.com")},
                "pending-hash",
                new Date(Date.now() + 60_000)
            );

            const users = await service.listUsers();

            expect(users).toEqual([
                {id: admin.id, name: "Alice Admin", email: "a***@example.com", roles: ["ADMIN"]},
                {id: guest.id, name: "Bob Guest", email: "*@example.com", roles: ["USER"]}
            ]);
        });

        test("grants and revokes STAFF role for a verified user", async () => {
            const guest = await createVerifiedUser("Bob Guest", "bob@example.com", "+491702222222", ["USER"]);

            const promoted = await service.updateUserRoles(guest.id, ["USER", "STAFF"]);
            expect(promoted).toMatchObject({roles: ["USER", "STAFF"], email: "b***@example.com"});

            const demoted = await service.updateUserRoles(guest.id, ["USER"]);
            expect(demoted.roles).toEqual(["USER"]);
        });

        test("rejects removing ADMIN role from the last admin", async () => {
            const admin = await createVerifiedUser("Alice Admin", "alice@example.com", "+491701111111", ["ADMIN"]);

            await expect(service.updateUserRoles(admin.id, ["USER"]))
                .rejects.toBeInstanceOf(LastAdminRemovalError);
        });

        test("allows removing ADMIN role when another verified admin exists", async () => {
            const firstAdmin = await createVerifiedUser("Alice Admin", "alice@example.com", "+491701111111", ["ADMIN"]);
            await createVerifiedUser("Carol Admin", "carol@example.com", "+491703333333", ["ADMIN"]);

            const updated = await service.updateUserRoles(firstAdmin.id, ["STAFF"]);

            expect(updated.roles).toEqual(["STAFF"]);
        });

        test("rejects unknown user with UserNotFoundError", async () => {
            await expect(service.updateUserRoles("missing-id", ["STAFF"]))
                .rejects.toBeInstanceOf(UserNotFoundError);
        });

        test("rejects empty or invalid roles with InvalidAuthRequestError", async () => {
            const guest = await createVerifiedUser("Bob Guest", "bob@example.com", "+491702222222", ["USER"]);

            await expect(service.updateUserRoles(guest.id, [])).rejects.toBeInstanceOf(InvalidAuthRequestError);
            await expect(service.updateUserRoles(guest.id, ["SUPERUSER" as UserRole]))
                .rejects.toBeInstanceOf(InvalidAuthRequestError);
        });
    });

    describe("admin user routes", () => {
        const next: NextFunction = jest.fn();

        test("listUsersRoute returns 200 with verified users", async () => {
            const guest = await createVerifiedUser("Bob Guest", "bob@example.com", "+491702222222", ["USER"]);
            const res = createResponse();

            await listUsersRoute(() => controller)({} as Request, res, next);

            expect(res.status).toHaveBeenCalledWith(200);
            expect(sentJson(res)).toEqual({
                users: [{id: guest.id, name: "Bob Guest", email: "b***@example.com", roles: ["USER"]}]
            });
        });

        test("updateUserRolesRoute returns 200 with updated user", async () => {
            const guest = await createVerifiedUser("Bob Guest", "bob@example.com", "+491702222222", ["USER"]);
            const res = createResponse();

            await updateUserRolesRoute(() => controller)(
                {params: {id: guest.id}, body: {roles: ["USER", "STAFF"]}} as unknown as Request,
                res,
                next
            );

            expect(res.status).toHaveBeenCalledWith(200);
            expect(sentJson(res).user).toMatchObject({id: guest.id, roles: ["USER", "STAFF"]});
        });

        test("updateUserRolesRoute returns 400 when roles array is missing", async () => {
            const res = createResponse();

            await updateUserRolesRoute(() => controller)(
                {params: {id: "user-1"}, body: {}} as unknown as Request,
                res,
                next
            );

            expect(res.status).toHaveBeenCalledWith(400);
        });

        test("updateUserRolesRoute returns 409 when removing the last admin", async () => {
            const admin = await createVerifiedUser("Alice Admin", "alice@example.com", "+491701111111", ["ADMIN"]);
            const res = createResponse();

            await updateUserRolesRoute(() => controller)(
                {params: {id: admin.id}, body: {roles: ["USER"]}} as unknown as Request,
                res,
                next
            );

            expect(res.status).toHaveBeenCalledWith(409);
        });
    });
});
