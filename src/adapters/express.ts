import type { Bouncer } from "../bouncer.js";

type ExpressRequest = {
  method: string;
  originalUrl: string;
  protocol: string;
  headers: Record<string, string | string[] | undefined>;
  socket: { remoteAddress?: string };
};
type ExpressResponse = {
  status: (status: number) => ExpressResponse;
  setHeader: (name: string, value: string) => unknown;
  send: (body: string) => unknown;
};

export function express(
  bouncer: Bouncer,
  clientIp?: (request: ExpressRequest) => string | undefined,
) {
  return async (
    incoming: ExpressRequest,
    outgoing: ExpressResponse,
    next: (error?: unknown) => void,
  ) => {
    try {
      const host = incoming.headers.host;
      if (typeof host !== "string" || !incoming.originalUrl.startsWith("/")) {
        throw new Error("expected a Host header and an absolute request path");
      }

      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      }
      const request = new Request(`${incoming.protocol}://${host}${incoming.originalUrl}`, {
        method: incoming.method, headers,
      });
      const address = clientIp?.(incoming) ?? incoming.socket.remoteAddress;
      const response = await bouncer.respond(request, address);
      if (!response) return next();

      response.headers.forEach((value, name) => outgoing.setHeader(name, value));
      outgoing.status(response.status).send(await response.text());
    } catch (error) {
      next(error);
    }
  };
}
