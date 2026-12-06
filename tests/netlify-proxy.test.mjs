import assert from "node:assert/strict";
import { createServer } from "node:http";
import { test } from "node:test";
import proxyApi from "../netlify/functions/api.mjs";

test("proxies API path, query, cookies, and response Set-Cookie", async (t) => {
  let received;
  const backend = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => { body += chunk; });
    request.on("end", () => {
      received = {
        url: request.url,
        cookie: request.headers.cookie,
        origin: request.headers.origin,
        forwardedFor: request.headers["x-forwarded-for"],
        body,
      };
      response.setHeader("content-type", "application/json");
      response.setHeader("set-cookie", "finora_session=test-token; HttpOnly; SameSite=Lax; Path=/");
      response.end(JSON.stringify({ ok: true }));
    });
  });

  await new Promise((resolve, reject) => {
    backend.once("error", reject);
    backend.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve) => backend.close(resolve)));

  const previousOrigin = process.env.API_ORIGIN;
  process.env.API_ORIGIN = `http://127.0.0.1:${backend.address().port}`;
  t.after(() => {
    if (previousOrigin === undefined) delete process.env.API_ORIGIN;
    else process.env.API_ORIGIN = previousOrigin;
  });

  const response = await proxyApi(
    new Request("https://fincrest.netlify.app/api/settings?source=test", {
      method: "PATCH",
      headers: {
        cookie: "finora_session=existing-token",
        origin: "https://fincrest.netlify.app",
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "Test User" }),
    }),
    { ip: "203.0.113.8" },
  );

  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie")?.includes("finora_session=test-token"), true);
  assert.deepEqual(await response.json(), { ok: true });
  assert.deepEqual(received, {
    url: "/api/settings?source=test",
    cookie: "finora_session=existing-token",
    origin: "https://fincrest.netlify.app",
    forwardedFor: "203.0.113.8",
    body: JSON.stringify({ name: "Test User" }),
  });
});
