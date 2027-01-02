import {NextFunction, Request, Response} from "express";
import {isProduction} from "../bootstrap/environment";

export function frontendCors(req: Request, res: Response, next: NextFunction): void {
    let allowedOrigin: string | undefined;
    if (isProduction()) {
        allowedOrigin = "https://app.nicoco.de";
    } else if (process.env.NODE_ENV?.trim().toUpperCase() === "LOCAL") {
        allowedOrigin = "http://localhost:3000";
    }
    if (!allowedOrigin) {
        next();
        return;
    }

    res.vary("Origin");
    if (req.get("origin") !== allowedOrigin) {
        next();
        return;
    }
    res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    res.setHeader("Access-Control-Expose-Headers", "Retry-After");
    if (req.method === "OPTIONS") {
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
        res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
        res.sendStatus(204);
        return;
    }
    next();
}
