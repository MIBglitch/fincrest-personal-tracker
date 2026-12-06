const requestHopHeaders = new Set([
  "connection",
  "content-length",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const responseHopHeaders = new Set([
  ...requestHopHeaders,
  "content-encoding",
]);

function errorResponse(status, message) {
  return Response.json(
    { error: message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export default async function proxyApi(request, context) {
  const configuredOrigin = process.env.API_ORIGIN;
  if (!configuredOrigin) {
    console.error("API_ORIGIN is not configured for the Netlify API proxy");
    return errorResponse(503, "API service is not configured");
  }

  let apiOrigin;
  try {
    apiOrigin = new URL(configuredOrigin);
  } catch {
    console.error("API_ORIGIN must be a valid HTTPS origin");
    return errorResponse(500, "API proxy configuration is invalid");
  }

  const localProtocol = apiOrigin.protocol === "http:"
    && ["localhost", "127.0.0.1", "::1"].includes(apiOrigin.hostname);
  if (
    (apiOrigin.protocol !== "https:" && !localProtocol)
    || apiOrigin.pathname !== "/"
    || apiOrigin.search
    || apiOrigin.hash
    || apiOrigin.username
    || apiOrigin.password
  ) {
    console.error("API_ORIGIN must be an HTTPS origin without credentials or a path");
    return errorResponse(500, "API proxy configuration is invalid");
  }

  const incomingUrl = new URL(request.url);
  const targetUrl = new URL(`${incomingUrl.pathname}${incomingUrl.search}`, apiOrigin.origin);
  const headers = new Headers(request.headers);
  for (const header of requestHopHeaders) headers.delete(header);
  if (context?.ip) headers.set("x-forwarded-for", context.ip);

  const options = {
    method: request.method,
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(25_000),
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    options.body = await request.arrayBuffer();
  }

  let upstream;
  try {
    upstream = await fetch(targetUrl, options);
  } catch (error) {
    console.error("Netlify API proxy could not reach the backend", error);
    return errorResponse(502, "API service is temporarily unavailable");
  }

  const responseHeaders = new Headers();
  for (const [name, value] of upstream.headers) {
    if (!responseHopHeaders.has(name.toLowerCase()) && name.toLowerCase() !== "set-cookie") {
      responseHeaders.append(name, value);
    }
  }
  const cookies = upstream.headers.getSetCookie?.() ?? [];
  for (const cookie of cookies) responseHeaders.append("set-cookie", cookie);
  if (cookies.length === 0) {
    const cookie = upstream.headers.get("set-cookie");
    if (cookie) responseHeaders.set("set-cookie", cookie);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const config = { path: "/api/*" };
