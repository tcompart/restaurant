import express from "express";
import request from "supertest";
import {requireRole} from "./requireRole";
import {UserRole} from "./user";

function application(roles?: UserRole[]) {
    const app = express();
    app.use((req, _res, next) => {
        if (roles) req.user = {id: "user", name: "User", roles};
        next();
    });
    app.get("/", requireRole("STAFF", "ADMIN"), (_req, res) => res.sendStatus(204));
    return app;
}

describe("requireRole", () => {
    it.each<UserRole>(["STAFF", "ADMIN"])("allows a user with the %s role", async role => {
        await request(application(["USER", role])).get("/").expect(204);
    });

    it("rejects a user without an allowed role", async () => {
        await request(application(["USER"])).get("/").expect(403, {message: "Forbidden"});
    });

    it("rejects a request without a user", async () => {
        await request(application()).get("/").expect(401, {message: "Unauthorized"});
    });
});
