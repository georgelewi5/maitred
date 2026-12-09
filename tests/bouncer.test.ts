import { afterEach, describe, expect, it, vi } from "vitest";
import { createBouncer } from "../src/bouncer.js";

const RANGES = async () => Response.json({ prefixes: [{ ipv4Prefix: "192.0.2.0/24" }] });
const POLICY = {
  categories: {
    training: { action: "deny" },
    search: { action: "allow", rate: "2/min", minTrust: "network" },
    "browser-agent": { action: "allow", minTrust: "signed" },
  },
};

afterEach(() => vi.useRealTimers());

describe("bouncer", () => {
  it("keeps humans allowed while rejecting denied agents", async () => {
    const bouncer = createBouncer(POLICY);
    expect((await bouncer.check(request())).action).toBe("allow");
    expect((await bouncer.check(request("GPTBot"))).action).toBe("deny");
    expect(await bouncer.respond(request())).toBeUndefined();
    expect((await bouncer.respond(request("GPTBot")))?.status).toBe(403);
  });

  it("allows requests within the limit, returns Retry-After, then resets the window", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const bouncer = createBouncer(POLICY, { fetch: RANGES });
    expect((await bouncer.check(request("OAI-SearchBot"), "192.0.2.1")).action).toBe("allow");
    expect((await bouncer.check(request("OAI-SearchBot"), "192.0.2.1")).action).toBe("allow");
    const response = await bouncer.respond(request("OAI-SearchBot"), "192.0.2.1");
    expect(response?.status).toBe(429);
    expect(response?.headers.get("retry-after")).toBe("60");
    vi.advanceTimersByTime(60000);
    expect((await bouncer.check(request("OAI-SearchBot"), "192.0.2.1")).action).toBe("allow");
  });

  it("isolates spoofed claims from verified quotas and reputation", async () => {
    const bouncer = createBouncer(POLICY, { fetch: RANGES });
    for (let attempt = 0; attempt < 8; attempt++) await bouncer.check(request("OAI-SearchBot"));
    expect((await bouncer.check(request("OAI-SearchBot"), "192.0.2.1")).action).toBe("allow");
    const claimed = request();
    claimed.headers.set("signature-agent", '"https://chatgpt.com"');
    expect(await bouncer.check(claimed)).toMatchObject({
      action: "limit", agent: { id: "openai-chatgpt-agent", trustLevel: "claimed" },
    });
  });

  it("halves a one-request allowance by doubling its window", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const bouncer = createBouncer({
      categories: { search: { action: "allow", rate: "1/min" } },
      reputation: { throttleBelow: 65, denyBelow: 15, halfLifeHours: 24 },
    }, { fetch: RANGES });
    expect(await bouncer.respond(request("OAI-SearchBot"), "192.0.2.1")).toBeUndefined();
    const response = await bouncer.respond(request("OAI-SearchBot"), "192.0.2.1");
    expect(response?.headers.get("retry-after")).toBe("120");
  });

  it("denies reported abuse and lets reputation recover with time", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const bouncer = createBouncer(POLICY, { fetch: RANGES });
    for (let report = 0; report < 4; report++) bouncer.report("openai-searchbot", "abuse");
    expect((await bouncer.check(request("OAI-SearchBot"), "192.0.2.1")).action).toBe("deny");
    vi.advanceTimersByTime(48 * 3600000);
    expect((await bouncer.check(request("OAI-SearchBot"), "192.0.2.1")).action).toBe("allow");
    expect(() => bouncer.report("made-up-bot", "abuse")).toThrow("unknown agent");
  });

  it("serves policy without consuming a quota and generates robots controls", async () => {
    const bouncer = createBouncer(POLICY);
    const policy = await bouncer.respond(new Request(
      "https://example.test/.well-known/agent-policy.json",
    ));
    expect(policy?.status).toBe(200);
    expect((await policy?.json()).categories.training.action).toBe("deny");
    const robots = bouncer.robotsTxt();
    expect(robots).toContain("User-agent: GPTBot\nDisallow: /");
    expect(robots).toContain("User-agent: Google-Extended\nDisallow: /");
    expect(robots).toContain("User-agent: OAI-SearchBot\nAllow: /");
    expect((await bouncer.respond(new Request(
      "https://example.test/.well-known/agent-policy.json", { method: "POST" },
    )))?.status).toBe(405);
  });
});

function request(userAgent = "Mozilla/5.0") {
  return new Request("https://example.test/", { headers: { "user-agent": userAgent } });
}
