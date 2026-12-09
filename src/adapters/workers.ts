import type { Bouncer } from "../bouncer.js";

export function workers<Environment, Context>(
  bouncer: Bouncer,
  next: (request: Request, env: Environment, context: Context) => Response | Promise<Response>,
) {
  return async (request: Request, env: Environment, context: Context) => {
    const response = await bouncer.respond(
      request, request.headers.get("cf-connecting-ip") ?? undefined,
    );
    if (response) return response;

    return next(request, env, context);
  };
}
