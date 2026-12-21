import {NextFunction, Request, Response} from "express";
import {getAuthJwtSecret, getAuthRepository, getSecurityCodec, getVerificationDelivery} from "../bootstrap/service-injection";
import {AuthController} from "./auth.controller";
import {AuthError, InvalidAuthRequestError, InvalidTokenError} from "./auth.errors";
import {AuthService} from "./auth.service";
import {sendError, sendJson} from "../http/response";

type AuthControllerFactory = () => AuthController;

export function getAuthController(
    repository = getAuthRepository(),
    codec = getSecurityCodec(),
    jwtSecret = getAuthJwtSecret()
): AuthController {
    return new AuthController(new AuthService(repository, codec, jwtSecret, getVerificationDelivery));
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sendAuthError(res: Response, error: unknown): void {
    if (error instanceof AuthError) {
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
