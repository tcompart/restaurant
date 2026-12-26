import {NextFunction, Request, Response} from "express";
import {getAuthController} from "./auth.routes";
import {InvalidTokenError} from "./auth.errors";
import {AuthenticatedUser} from "./user";
import {sendError} from "../http/response";

type TokenVerifier = (token: string) => Promise<AuthenticatedUser>;
export type ReservationScope =
    | { kind: "own"; userId: string }
    | { kind: "all" };

export function authenticate(verify: TokenVerifier = token => getAuthController().verifyToken(token)) {
    return async (req: Request, res: Response, next: NextFunction) => {
        const authorization = req.get("authorization");
        const match = /^Bearer\s+(\S+)$/i.exec(authorization?.trim() ?? "");
        if (!match) {
            return res.status(401).json({message: "Unauthorized"});
        }

        try {
            req.user = await verify(match[1]!);
            return next();
        } catch (error) {
            if (error instanceof InvalidTokenError) {
                return res.status(401).json({message: "Unauthorized"});
            }
            return sendError(res, error);
        }
    };
}

/** Returns the authenticated user's id, or undefined when it is missing or blank. */
export function authenticatedUserId(req: Request): string | undefined {
    const id = req.user?.id;
    return typeof id === "string" && id.trim() !== "" ? id : undefined;
}

export function reservationScope(user: AuthenticatedUser): ReservationScope {
    return user.roles.some(role => role === "ADMIN" || role === "STAFF")
        ? {kind: "all"}
        : {kind: "own", userId: user.id};
}