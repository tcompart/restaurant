import {NextFunction, Request, Response} from "express";
import {AuthenticatedUser, UserRole} from "./user";

declare global {
    namespace Express {
        interface Request {
            user?: AuthenticatedUser;
        }
    }
}

export function requireRole(...roles: UserRole[]) {
    return (req: Request, res: Response, next: NextFunction) => {
        const user = req.user;
        if (!user) {
            return res.status(401).json({message: "Unauthorized"});
        }
        if (!roles.some(role => user.roles.includes(role))) {
            return res.status(403).json({message: "Forbidden"});
        }
        return next();
    };
}