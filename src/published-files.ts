const MAX_BYTES = 1024 * 1024;
const MAX_AGE_SECONDS = 86400;

export class PublishedFiles {
  private files = new Map<string, { expires: number; body: unknown }>();
  private pending = new Map<string, Promise<unknown>>();
  private failures = new Map<string, number>();

  constructor(private read: typeof fetch = fetch) {}

  async get(address: string): Promise<unknown> {
    const cached = this.files.get(address);
    if (cached && cached.expires > Date.now()) return cached.body;
    if ((this.failures.get(address) ?? 0) > Date.now()) {
      throw new Error(`published file is temporarily unavailable: "${address}"`);
    }

    const pending = this.pending.get(address);
    if (pending) return pending;

    const loading = this.load(address);
    this.pending.set(address, loading);
    try {
      return await loading;
    } catch (error) {
      this.failures.set(address, Date.now() + 30000);
      throw error;
    } finally {
      this.pending.delete(address);
    }
  }

  private async load(address: string) {
    const response = await this.read(address, {
      redirect: "manual",
      signal: AbortSignal.timeout(5000),
      headers: { accept: "application/http-message-signatures-directory+json, application/json" },
    });
    if (response.status !== 200 || !response.body) {
      throw new Error(`could not read "${address}": HTTP ${response.status}`);
    }

    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;

      size += chunk.value.length;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new Error(`published file exceeds ${MAX_BYTES} bytes: "${address}"`);
      }

      chunks.push(chunk.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const text = new TextDecoder().decode(bytes);
    // Amazon embeds its published range JSON in an HTML pre/code block.
    const json = response.headers.get("content-type")?.includes("text/html")
      ? /<pre\b[^>]*>\s*(?:<code\b[^>]*>)?([\s\S]*?)(?:<\/code>)?\s*<\/pre>/i.exec(text)?.[1]
      : text;
    if (json === undefined) throw new Error(`no published JSON found at "${address}"`);
    const body: unknown = JSON.parse(json);
    const control = response.headers.get("cache-control") ?? "";
    const age = Math.max(0, Number(response.headers.get("age") ?? 0));
    const maxAge = Number(/(?:^|,)\s*max-age=(\d+)/i.exec(control)?.[1] ?? 3600);
    const seconds = /no-store|no-cache/i.test(control) ? 0 : Math.min(maxAge, MAX_AGE_SECONDS);
    this.files.set(address, { body, expires: Date.now() + Math.max(0, seconds - age) * 1000 });
    this.failures.delete(address);
    return body;
  }
}
