import request from "supertest";
import { describe, expect, it } from "vitest";
import { app } from "./app.js";

describe("FINCREST API", () => {
  it("reports a healthy service", async () => {
    const response = await request(app).get("/api/health");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok", service: "fincrest-api" });
  });

  it("rejects protected data without a session", async () => {
    const response = await request(app).get("/api/accounts");
    expect(response.status).toBe(401);
  });

  it("allows logout to clear a stale session", async () => {
    const response = await request(app).post("/api/auth/logout");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ success: true });
    expect(response.headers["set-cookie"]?.[0]).toContain("finora_session=");
  });

  it.skipIf(Boolean(process.env.DATABASE_URL))("persists the selected theme in preview mode", async () => {
    const client = request.agent(app);
    const registration = await client.post("/api/auth/register").send({
      name: "Theme Test",
      email: `theme-${Date.now()}@finora.local`,
      password: "ThemeTest123",
    });
    expect(registration.status).toBe(201);
    expect((await client.get("/api/auth/me")).body.theme).toBe("dark");

    const update = await client.patch("/api/settings").send({ theme: "light" });
    expect(update.status).toBe(200);
    expect(update.body.theme).toBe("light");
    expect(update.body).not.toHaveProperty("passwordHash");
    expect((await client.get("/api/auth/me")).body.theme).toBe("light");
  });

  it.skipIf(Boolean(process.env.DATABASE_URL))("saves, returns, and clears a profile photo in preview mode", async () => {
    const client = request.agent(app);
    const registration = await client.post("/api/auth/register").send({
      name: "Avatar Test",
      email: `avatar-${Date.now()}@finora.local`,
      password: "AvatarTest123",
    });
    expect(registration.status).toBe(201);

    const invalid = await client.patch("/api/settings").send({ avatarDataUrl: "data:image/svg+xml;base64,PHN2Zz4=" });
    expect(invalid.status).toBe(400);

    const avatarDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jgU8AAAAASUVORK5CYII=";
    const update = await client.patch("/api/settings").send({ avatarDataUrl });
    expect(update.status).toBe(200);
    expect(update.body.avatarDataUrl).toBe(avatarDataUrl);
    expect((await client.get("/api/auth/me")).body.avatarDataUrl).toBe(avatarDataUrl);

    const clear = await client.patch("/api/settings").send({ avatarDataUrl: null });
    expect(clear.status).toBe(200);
    expect(clear.body.avatarDataUrl).toBeNull();
    expect((await client.get("/api/auth/me")).body.avatarDataUrl).toBeNull();
  });

  it.skipIf(Boolean(process.env.DATABASE_URL) || process.env.NODE_ENV === "production")("resets passwords with a single-use token", async () => {
    const email = `reset-${Date.now()}@finora.local`;
    const registration = await request(app).post("/api/auth/register").send({
      name: "Reset Test",
      email,
      password: "OldPassword123",
    });
    expect(registration.status).toBe(201);

    const unknownEmail = await request(app).post("/api/auth/forgot-password").send({ email: "missing@finora.local" });
    const resetRequest = await request(app).post("/api/auth/forgot-password").send({ email });
    expect(unknownEmail.status).toBe(200);
    expect(resetRequest.status).toBe(200);
    expect(unknownEmail.body.message).toBe(resetRequest.body.message);
    expect(typeof resetRequest.body.developmentResetToken).toBe("string");

    const token = resetRequest.body.developmentResetToken;
    const reset = await request(app).post("/api/auth/reset-password").send({ token, password: "NewPassword456" });
    expect(reset.status).toBe(200);
    expect((await request(app).post("/api/auth/reset-password").send({ token, password: "AnotherPassword789" })).status).toBe(400);
    expect((await request(app).post("/api/auth/login").send({ email, password: "OldPassword123" })).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send({ email, password: "NewPassword456" })).status).toBe(200);
  });
});
