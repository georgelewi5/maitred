import type { Bouncer } from "../bouncer.js";

export function next(bouncer: Bouncer, clientIp?: (request: Request) => string | undefined) {
  return (request: Request) => bouncer.respond(request, clientIp?.(request));
}
