import { describe, expect, it } from "vitest";
import { createIdentifier } from "../src/identify.js";
import { inCidr, ipRanges } from "../src/network.js";
import { registry } from "../src/registry.js";

const GPTBOT = registry.find((agent) => agent.id === "openai-gptbot")!;
const GOOGLEBOT = registry.find((agent) => agent.id === "google-googlebot")!;
const FETCH_RANGES = async () => Response.json({
  prefixes: [{ ipv4Prefix: "192.0.2.0/24" }, { ipv6Prefix: "2001:db8::/32" }],
});

describe("CIDR matching", () => {
  it.each([
    ["192.0.2.12", "192.0.2.0/24", true],
    ["192.0.3.12", "192.0.2.0/24", false],
    ["192.0.2.0", "192.0.2.0/32", true],
    ["192.0.2.1", "192.0.2.0/32", false],
    ["192.0.2.1", "0.0.0.0/0", true],
    ["2001:db8::1", "2001:db8::/32", true],
    ["2001:db9::1", "2001:db8::/32", false],
    ["::1", "::1/128", true],
    ["::2", "::1/128", false],
    ["::ffff:192.0.2.12", "192.0.2.0/24", true],
    ["::ffff:192.0.3.12", "192.0.2.0/24", false],
    ["2001:db8::1", "192.0.2.0/24", false],
  ])("matches %s against %s", (address, range, expected) => {
    expect(inCidr(address, range)).toBe(expected);
  });

  it("rejects invalid addresses and malformed range files", () => {
    expect(() => inCidr("256.1.1.1", "192.0.2.0/24")).toThrow("invalid IP");
    expect(() => inCidr("2001:db8::1]/path", "2001:db8::/32")).toThrow("invalid IP");
    expect(() => inCidr("192.0.2.1", "192.0.2.0/33")).toThrow("invalid CIDR");
    expect(() => ipRanges({ prefixes: [{ ipv4Prefix: "not an address" }] })).toThrow();
    expect(() => ipRanges({ ranges: ["192.0.2.0/24"] })).toThrow("prefixes");
  });
});

describe("agent identification", () => {
  it("requires both a matching UA token and a published network", async () => {
    const identify = createIdentifier([GPTBOT], FETCH_RANGES);
    const request = botRequest("GPTBot/1.0");
    expect((await identify(request, "192.0.2.10")).trustLevel).toBe("network");
    expect((await identify(request, "2001:db8::10")).trustLevel).toBe("network");
    expect((await identify(request, "198.51.100.1")).trustLevel).toBe("claimed");
    expect((await identify(botRequest("NotGPTBot/1.0"), "192.0.2.10")).trustLevel).toBe("unknown");
    expect((await identify(botRequest("Chrome/130"), "192.0.2.10")).trustLevel).toBe("unknown");
  });

  it("confirms reverse DNS forwards and checks suffix boundaries", async () => {
    const google = { ...GOOGLEBOT, verify: { ...GOOGLEBOT.verify, ipRanges: null } };
    const request = botRequest("Googlebot/2.1");
    const dns = {
      reverse: async () => ["crawl.googlebot.com."],
      lookup: async () => ["192.0.2.10"],
    };
    expect((await createIdentifier([google], FETCH_RANGES, dns)(request, "192.0.2.10"))
      .trustLevel).toBe("network");
    dns.lookup = async () => ["192.0.2.11"];
    expect((await createIdentifier([google], FETCH_RANGES, dns)(request, "192.0.2.10"))
      .trustLevel).toBe("claimed");
    dns.reverse = async () => ["fake.googlebot.com.evil.test"];
    expect((await createIdentifier([google], FETCH_RANGES, dns)(request, "192.0.2.10"))
      .trustLevel).toBe("claimed");
    expect((await createIdentifier([google])(request, "192.0.2.10")).trustLevel).toBe("claimed");
  });

  it("leaves robots-only tokens and ordinary browsers unknown", async () => {
    const identify = createIdentifier(registry, FETCH_RANGES);
    expect((await identify(botRequest("Google-Extended"))).trustLevel).toBe("unknown");
    expect((await identify(botRequest("Applebot-Extended"))).trustLevel).toBe("unknown");
    expect((await identify(botRequest("Mozilla/5.0 Chrome/130"))).trustLevel).toBe("unknown");
  });

  it("reads Amazon's HTML-wrapped range JSON without treating markup as a range", async () => {
    const amazon = registry.find((agent) => agent.id === "amazon-amazonbot")!;
    const identify = createIdentifier([amazon], async () => new Response(
      `<html><pre><code class="container">{"prefixes":[{"ipv4Prefix":"192.0.2.1"}]}</code></pre></html>`,
      { headers: { "content-type": "text/html" } },
    ));
    expect((await identify(botRequest("Amazonbot"), "192.0.2.1")).trustLevel).toBe("network");
    expect((await identify(botRequest("Amazonbot"), "192.0.2.2")).trustLevel).toBe("claimed");
  });
});

function botRequest(userAgent: string) {
  return new Request("https://example.test/", { headers: { "user-agent": userAgent } });
}
