import {NextFunction, Request, Response} from "express";
import {
    getAdminSetupStore,
    getAuthJwtSecret,
    getAuthRepository,
    getPasswordResetDelivery,
    getSecurityCodec,
    getSmsNotifier,
    getVerificationDelivery
} from "../bootstrap/service-injection";
import {AuthController} from "./auth.controller";
import {AuthError, InvalidAuthRequestError, InvalidTokenError, TooManyRequestsError} from "./auth.errors";
import {AuthService} from "./auth.service";
import {UserRole} from "./user";
import {sendError, sendJson} from "../http/response";

type AuthControllerFactory = () => AuthController;

export function getAuthController(
    repository = getAuthRepository(),
    codec = getSecurityCodec(),
    jwtSecret = getAuthJwtSecret(),
    adminSetup = getAdminSetupStore()
): AuthController {
    return new AuthController(new AuthService(repository, codec, jwtSecret, getVerificationDelivery, adminSetup, getPasswordResetDelivery, getSmsNotifier));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sendAuthError(res: Response, error: unknown): void {
    if (error instanceof AuthError) {
        if (error instanceof TooManyRequestsError) {
            res.setHeader("Retry-After", String(Math.max(1, Math.ceil(error.retryAfterSeconds))));
        }
        sendJson(res, error.statusCode, {message: error.message});
        return;
    }
    sendError(res, error);
}

export function registerRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) ||
            typeof body.name !== "string" ||
            typeof body.email !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Name and email are required."));
            return;
        }

        try {
            const result = await controllerFactory().register({
                name: body.name,
                email: body.email
            });
            sendJson(res, 201, result);
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function completeRegistrationRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) ||
            typeof body.verificationToken !== "string" ||
            typeof body.phone !== "string" ||
            typeof body.password !== "string") {
            sendAuthError(
                res,
                new InvalidAuthRequestError("Verification token, phone, and password are required.")
            );
            return;
        }

        try {
            const result = await controllerFactory().completeRegistration({
                verificationToken: body.verificationToken,
                phone: body.phone,
                password: body.password
            });
            sendJson(res, 200, result);
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function loginRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) || typeof body.email !== "string" || typeof body.password !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Email and password are required."));
            return;
        }

        try {
            const result = await controllerFactory().login({
                email: body.email,
                password: body.password
            });
            sendJson(res, 200, result);
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function requestPasswordResetRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) || typeof body.email !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Email is required."));
            return;
        }

        try {
            await controllerFactory().requestPasswordReset({email: body.email});
            sendJson(res, 202, {message: "If a verified account exists for this email, a reset link has been sent."});
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function confirmPasswordResetRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) || typeof body.resetToken !== "string" || typeof body.password !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Reset token and password are required."));
            return;
        }

        try {
            const challenge = await controllerFactory().resetPassword({resetToken: body.resetToken, password: body.password});
            if (challenge) {
                sendJson(res, 200, challenge);
                return;
            }
            res.status(204).end();
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function verifyTokenRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const authorization = req.get("authorization");
        const match = new RegExp(/^Bearer\s+(\S+)$/i).exec(authorization?.trim() ?? "");
        if (!match) {
            sendAuthError(res, new InvalidTokenError());
            return;
        }

        try {
            const user = await controllerFactory().verifyToken(match[1]!);
            sendJson(res, 200, {user});
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

function userIdOf(req: Request): string {
    return req.user!.id;
}

export function requestPhoneVerificationRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        try {
            await controllerFactory().requestPhoneVerification(userIdOf(req));
            sendJson(res, 202, {message: "A verification code has been sent by SMS."});
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function confirmPhoneVerificationRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) || typeof body.code !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Verification code is required."));
            return;
        }
        try {
            const result = await controllerFactory().confirmPhoneVerification(userIdOf(req), body.code);
            sendJson(res, 200, {...result, phoneVerified: true});
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function twoFactorStatusRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        try {
            sendJson(res, 200, await controllerFactory().getTwoFactorStatus(userIdOf(req)));
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function startTotpSetupRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        try {
            sendJson(res, 200, await controllerFactory().startTotpSetup(userIdOf(req)));
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function confirmTotpSetupRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) || typeof body.code !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Verification code is required."));
            return;
        }
        try {
            sendJson(res, 200, await controllerFactory().confirmTotpSetup(userIdOf(req), body.code));
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function requestTwoFactorSmsCodeRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        try {
            await controllerFactory().requestTwoFactorSmsCode(userIdOf(req));
            sendJson(res, 202, {message: "A confirmation code has been sent by SMS."});
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

function twoFactorConfirmation(body: unknown): {password: string; method: string; code: string} | undefined {
    if (!isRecord(body) || typeof body.password !== "string" || typeof body.code !== "string" ||
        (body.method !== undefined && typeof body.method !== "string")) {
        return undefined;
    }
    return {password: body.password, method: body.method as string, code: body.code};
}

export function disableTwoFactorRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const input = twoFactorConfirmation(req.body);
        if (!input) {
            sendAuthError(res, new InvalidAuthRequestError("Password, two-factor method, and code are required."));
            return;
        }
        try {
            await controllerFactory().disableTwoFactor(userIdOf(req), input);
            res.status(204).end();
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function regenerateBackupCodesRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const input = twoFactorConfirmation(req.body);
        if (!input) {
            sendAuthError(res, new InvalidAuthRequestError("Password, two-factor method, and code are required."));
            return;
        }
        try {
            sendJson(res, 200, await controllerFactory().regenerateBackupCodes(userIdOf(req), input));
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function requestLoginSmsCodeRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) || typeof body.challengeToken !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Challenge token is required."));
            return;
        }
        try {
            await controllerFactory().requestLoginSmsCode(body.challengeToken);
            sendJson(res, 202, {message: "A login code has been sent by SMS."});
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

function twoFactorLogin(body: unknown): {challengeToken: string; method?: string; code: string} | undefined {
    if (!isRecord(body) || typeof body.challengeToken !== "string" || typeof body.code !== "string" ||
        (body.method !== undefined && typeof body.method !== "string")) {
        return undefined;
    }
    return {challengeToken: body.challengeToken, method: body.method as string | undefined, code: body.code};
}

export function completeLoginTwoFactorRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const input = twoFactorLogin(req.body);
        if (!input) {
            sendAuthError(res, new InvalidAuthRequestError("Challenge token, two-factor method, and code are required."));
            return;
        }
        try {
            sendJson(res, 200, await controllerFactory().completeLoginTwoFactor(input));
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function requestPasswordResetSmsCodeRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) || typeof body.challengeToken !== "string" || typeof body.resetToken !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Challenge token and reset token are required."));
            return;
        }
        try {
            await controllerFactory().requestPasswordResetSmsCode(body.challengeToken, body.resetToken);
            sendJson(res, 202, {message: "A confirmation code has been sent by SMS."});
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function resetPasswordWithTwoFactorRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        const input = twoFactorLogin(body);
        if (!input || !isRecord(body) || typeof body.resetToken !== "string" || typeof body.password !== "string") {
            sendAuthError(
                res,
                new InvalidAuthRequestError("Challenge token, reset token, password, two-factor method, and code are required.")
            );
            return;
        }
        try {
            await controllerFactory().resetPasswordWithTwoFactor({
                ...input,
                resetToken: body.resetToken as string,
                password: body.password as string
            });
            res.status(204).end();
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function registerInitialAdminRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) ||
            typeof body.setupToken !== "string" ||
            typeof body.name !== "string" ||
            typeof body.email !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Setup token, name, and email are required."));
            return;
        }

        try {
            const result = await controllerFactory().registerInitialAdmin({
                setupToken: body.setupToken,
                name: body.name,
                email: body.email
            });
            sendJson(res, 201, result);
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function promoteInitialAdminRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const body = req.body;
        if (!isRecord(body) ||
            typeof body.setupToken !== "string" ||
            typeof body.email !== "string" ||
            typeof body.password !== "string") {
            sendAuthError(res, new InvalidAuthRequestError("Setup token, email, and password are required."));
            return;
        }

        try {
            const result = await controllerFactory().promoteInitialAdmin({
                setupToken: body.setupToken,
                email: body.email,
                password: body.password
            });
            sendJson(res, 200, result);
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function listUsersRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (_req: Request, res: Response, _next: NextFunction) => {
        try {
            const users = await controllerFactory().listUsers();
            sendJson(res, 200, {users});
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}

export function updateUserRolesRoute(controllerFactory: AuthControllerFactory = getAuthController) {
    return async (req: Request, res: Response, _next: NextFunction) => {
        const {id} = req.params;
        const body = req.body;
        if (typeof id !== "string" || !isRecord(body) || !Array.isArray(body.roles) ||
            !body.roles.every(role => typeof role === "string")) {
            sendAuthError(res, new InvalidAuthRequestError("User id and roles array are required."));
            return;
        }

        try {
            const user = await controllerFactory().updateUserRoles(id, body.roles as UserRole[]);
            sendJson(res, 200, {user});
        } catch (error) {
            sendAuthError(res, error);
        }
    };
}
