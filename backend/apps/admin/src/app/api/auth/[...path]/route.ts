import { getNeonAuth } from "@/lib/auth/server";

type AuthMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH";
type RouteContext = { params: Promise<{ path: string[] }> };

function route(method: AuthMethod) {
  return async (request: Request, context: RouteContext) => {
    try {
      const { path } = await context.params;
      if (method === "POST" && path[0] === "sign-up") {
        return Response.json({ error: { code: "STAFF_SIGN_UP_DISABLED" } }, { status: 403 });
      }
      const handler = getNeonAuth().handler()[method];
      return await handler(request, context);
    } catch (error) {
      const detail = error instanceof Error
        ? error.message.replace(/https?:\/\/[^\s]+/g, "[url]").replace(/[A-Za-z0-9_-]{40,}/g, "[redacted]").slice(0, 180)
        : "UnknownError";
      console.error("Neon Auth proxy failed", detail);
      return Response.json({ error: "Neon Auth is not configured for this app." }, { status: 503 });
    }
  };
}

export const GET = route("GET");
export const POST = route("POST");
export const PUT = route("PUT");
export const DELETE = route("DELETE");
export const PATCH = route("PATCH");
