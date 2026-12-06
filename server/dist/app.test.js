"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const supertest_1 = __importDefault(require("supertest"));
const vitest_1 = require("vitest");
const app_js_1 = require("./app.js");
(0, vitest_1.describe)("FINORA API", () => {
    (0, vitest_1.it)("reports a healthy service", async () => {
        const response = await (0, supertest_1.default)(app_js_1.app).get("/api/health");
        (0, vitest_1.expect)(response.status).toBe(200);
        (0, vitest_1.expect)(response.body).toEqual({ status: "ok", service: "finora-api" });
    });
    (0, vitest_1.it)("rejects protected data without a session", async () => {
        const response = await (0, supertest_1.default)(app_js_1.app).get("/api/accounts");
        (0, vitest_1.expect)(response.status).toBe(401);
    });
});
