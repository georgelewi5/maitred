import { afterEach, describe, expect, it, vi } from "vitest";
import { createIdentifier } from "../src/identify.js";
import { registry } from "../src/registry.js";

const ORIGIN = "https://signature-agent.test";
const KEY = { kty: "OKP", crv: "Ed25519", x: "JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs" };
const KEY_ID = "poqkLGiymh_W0uP6PZFw-dvez3QJT5SolqXBCW38r0U";
const AGENT = {
  ...registry.find((agent) => agent.id === "openai-chatgpt-agent")!,
  verify: { signatureAgent: ORIGIN, ipRanges: null, rdns: null },
};
// These are the Ed25519 vectors in Appendix E.2 of the October 2026 IETF draft.
const VECTORS = [
  {
    agent: `sig2="${ORIGIN}"`,
    component: '"signature-agent";key="sig2"',
    expires: 4889289600,
    nonce: "n9p433xm+NJ3ph3upfBIGmsuwHw387YV7Q/F+6BSpGCVjYCqQw6rznNA8PVVLySrAWsv0hQtFioQb6E1YsauiA==",
    signature: "CGokAoY/FrPpyuzTe1Fb2kLTAH9Idw6qSFd1+D77r1firsMRCxeuLu5e6O+ek3zQgDMAzjiXtLVfqE00xnABCQ==",
  },
  {
    agent: `"${ORIGIN}"`,
    component: '"signature-agent"',
    expires: 1735693200,
    nonce: "e8N7S2MFd/qrd6T2R3tdfAuuANngKI7LFtKYI/vowzk4lAZYadIX6wW25MwG7DCT9RUKAJ0qVkU0mEeLElW1qg==",
    signature: "jdq0SqOwHdyHr9+r5jw3iYZH6aNGKijYp/EstF4RQTQdi5N5YYKrD+mCT1HA1nZDsi6nJKuHxUi/5Syp3rLWBA==",
  },
];

afterEach(() => vi.useRealTimers());

describe("Web Bot Auth", () => {
  it.each(VECTORS)("verifies the draft's Ed25519 vector: $component", async (vector) => {
    vi.useFakeTimers().setSystemTime(new Date("2025-01-01T00:10:00Z"));
    const read = vi.fn<typeof fetch>(async () => Response.json({ keys: [KEY] }));
    const identify = createIdentifier([AGENT], read);
    expect(await identify(vectorRequest(vector))).toMatchObject({ trustLevel: "signed" });
    expect(read.mock.calls[0]?.[0]).toBe(`${ORIGIN}/.well-known/http-message-signatures-directory`);
    expect(await identify(vectorRequest(vector))).toMatchObject({ trustLevel: "claimed" });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("rejects expired signatures and signatures from the future", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2025-01-02T00:00:00Z"));
    const identify = createIdentifier([AGENT], async () => Response.json({ keys: [KEY] }));
    expect((await identify(vectorRequest(VECTORS[1]))).trustLevel).toBe("claimed");
    vi.setSystemTime(new Date("2024-12-31T00:00:00Z"));
    expect((await identify(vectorRequest(VECTORS[0]))).trustLevel).toBe("claimed");
  });

  it("requires the thumbprint, rather than trusting a key's kid field", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2025-01-01T00:10:00Z"));
    const wrongKey = { ...KEY, x: "7vzU3jkZyZSbAfmFh8jbMfgrtaeoBKddBl7NMRnCalM", kid: KEY_ID };
    const identify = createIdentifier([AGENT], async () => Response.json({ keys: [wrongKey] }));
    expect((await identify(vectorRequest(VECTORS[0]))).trustLevel).toBe("claimed");
  });

  it("never fetches an unregistered signing URL", async () => {
    const read = vi.fn();
    const identify = createIdentifier([AGENT], read);
    const request = vectorRequest(VECTORS[0]);
    request.headers.set("signature-agent", 'sig2="https://127.0.0.1/private"');
    expect((await identify(request)).trustLevel).toBe("unknown");
    expect(read).not.toHaveBeenCalled();
  });

  it("accepts a replay only once when requests arrive together", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2025-01-01T00:10:00Z"));
    const read = vi.fn<typeof fetch>(async () => Response.json({ keys: [KEY] }));
    const identify = createIdentifier([AGENT], read);
    const decisions = await Promise.all([
      identify(vectorRequest(VECTORS[0])), identify(vectorRequest(VECTORS[0])),
    ]);
    expect(decisions.map((agent) => agent.trustLevel).sort()).toEqual(["claimed", "signed"]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("stops accepting a removed key when the cached directory expires", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2025-01-01T00:10:00Z"));
    let removed = false;
    const identify = createIdentifier([AGENT], async () => Response.json(
      { keys: removed ? [] : [KEY] }, { headers: { "cache-control": "max-age=1" } },
    ));
    expect((await identify(vectorRequest(VECTORS[0]))).trustLevel).toBe("signed");
    removed = true;
    vi.advanceTimersByTime(1001);
    expect((await identify(vectorRequest(VECTORS[1]))).trustLevel).toBe("claimed");
  });

  it("rejects duplicate parameters, tampering and unsigned agent claims", async () => {
    vi.useFakeTimers().setSystemTime(new Date("2025-01-01T00:10:00Z"));
    const identify = createIdentifier([AGENT], async () => Response.json({ keys: [KEY] }));
    const duplicate = vectorRequest(VECTORS[0]);
    duplicate.headers.append("signature-input", ';created=1735689600');
    expect((await identify(duplicate)).trustLevel).toBe("claimed");
    const tampered = new Request("https://other.test/", { headers: vectorRequest(VECTORS[0]).headers });
    expect((await identify(tampered)).trustLevel).toBe("claimed");
    const unsigned = new Request("https://example.com", { headers: { "signature-agent": `"${ORIGIN}"` } });
    expect((await identify(unsigned)).trustLevel).toBe("claimed");
  });
});

function vectorRequest(vector: (typeof VECTORS)[number]) {
  const parameters = [
    `("@authority" ${vector.component});created=1735689600`,
    `keyid="${KEY_ID}"`, 'alg="ed25519"', `expires=${vector.expires}`,
    `nonce="${vector.nonce}"`, 'tag="web-bot-auth"',
  ].join(";");
  return new Request("https://example.com/", {
    headers: {
      "signature-agent": vector.agent,
      "signature-input": `sig2=${parameters}`,
      signature: `sig2=:${vector.signature}:`,
    },
  });
}
