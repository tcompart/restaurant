import express from "express";
import request from "supertest";
import {authenticate} from "./authenticate";
import {InvalidTokenError} from "./auth.errors";
import {requireRole} from "./requireRole";

describe("authenticate", () => {
    const user = {id: "id", name: "Name", roles: ["USER" as const]};
    const verify = jest.fn(async (token: string) => {
        if (token !== "valid") throw new InvalidTokenError();
        return user;
    });
    const app = express();
    app.get("/", authenticate(verify), requireRole("USER"), (req, res) => res.json(req.user));

    beforeEach(() => verify.mockClear());

    it("uses the verified identity for authorization", async () => {
        await request(app).get("/").set("Authorization", "Bearer valid").expect(200, user);
        expect(verify).toHaveBeenCalledWith("valid");
    });

    it.each(["", "Basic valid", "Bearer", "Bearer invalid"])("rejects invalid credentials %s", async header => {
        await request(app).get("/").set("Authorization", header).expect(401);
    });

    it("does not treat a verification service failure as invalid credentials", async () => {
        const failingApp = express();
        failingApp.get("/", authenticate(async () => {
            throw new Error("Database unavailable");
        }), (_req, res) => res.sendStatus(204));

        await request(failingApp).get("/").set("Authorization", "Bearer valid").expect(500);
    });
});
