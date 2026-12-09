import type { Bouncer } from "../bouncer.js";

export function hono(bouncer: Bouncer, clientIp?: (request: Request) => string | undefined) {
  return async (context: { req: { raw: Request } }, next: () => Promise<void>) => {
    const request = context.req.raw;
    const response = await bouncer.respond(request, clientIp?.(request));
    if (response) return response;

    await next();
  };
}
