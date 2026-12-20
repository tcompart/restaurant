import {UserRole} from "./user";

/**
 * Middleware to require a specific role for accessing a route.
 * @param roles - The roles that are allowed to access the route.
 * @returns A middleware function that checks if the user has one of the required roles.
 * @param roles
 */
export function requireRole(...roles: UserRole[]) {
    return (req: any, res: any, next: any) => {
        const userRoles = req.user?.roles || [];
        const hasRole = roles.some(role => userRoles.includes(role));
        if (!hasRole) {
            return res.status(403).json({message: "Forbidden"});
        }
        next();
    }
}