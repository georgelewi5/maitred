import { createServer } from "node:http";
import { Hono } from "hono";
import expressApp from "express";
import { describe, expect, it } from "vitest";
import { createBouncer } from "../src/bouncer.js";
import { hono } from "../src/adapters/hono.js";
import { next } from "../src/adapters/next.js";
import { workers } from "../src/adapters/workers.js";
import { express } from "../src/adapters/express.js";

const POLICY = { categories: { training: { action: "deny" } } };

describe("framework adapters", () => {
  it("integrates with Hono and exposes the policy before the route", async () => {
    const app = new Hono();
    app.use("*", hono(createBouncer(POLICY)));
    app.get("*", (context) => context.text("Welcome."));
    expect((await app.request("/")).status).toBe(200);
    expect((await app.request("/", { headers: { "user-agent": "GPTBot" } })).status).toBe(403);
    const response = await app.request("/.well-known/agent-policy.json");
    expect((await response.json()).categories.training.action).toBe("deny");
  });

  it("lets Next.js continue when allowed and returns a denial when blocked", async () => {
    const middleware = next(createBouncer(POLICY));
    expect(await middleware(new Request("https://example.test/"))).toBeUndefined();
    const request = new Request("https://example.test/", { headers: { "user-agent": "GPTBot" } });
    expect((await middleware(request))?.status).toBe(403);
  });

  it("preserves Workers bindings and execution context on allowed requests", async () => {
    const env = { greeting: "Welcome." };
    const context = { waitUntil: (_promise: Promise<unknown>) => undefined };
    const fetch = workers(createBouncer(POLICY), (_request, bindings: typeof env, execution) => {
      expect(execution).toBe(context);
      return new Response(bindings.greeting);
    });
    expect(await (await fetch(new Request("https://example.test/"), env, context)).text())
      .toBe("Welcome.");
    expect((await fetch(new Request("https://example.test/", {
      headers: { "user-agent": "GPTBot" },
    }), env, context)).status).toBe(403);
  });

  it("integrates with Express over HTTP without trusting forwarded IP headers", async () => {
    const app = expressApp();
    const bouncer = createBouncer({
      categories: { search: { action: "allow", minTrust: "network" } },
      claimedButUnverified: "deny",
    }, { fetch: async () => Response.json({ prefixes: [{ ipv4Prefix: "192.0.2.0/24" }] }) });
    app.use(express(bouncer));
    app.get("/", (_request, response) => response.send("Welcome."));
    const server = createServer(app);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("test server has no TCP address");
      const url = `http://127.0.0.1:${address.port}`;
      expect((await fetch(url)).status).toBe(200);
      expect((await fetch(url, { headers: {
        "user-agent": "OAI-SearchBot", "x-forwarded-for": "192.0.2.1",
      } })).status).toBe(403);
      expect((await fetch(`${url}/.well-known/agent-policy.json`)).status).toBe(200);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  });
});
