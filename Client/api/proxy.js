const BACKEND_BASE_URL = (
  process.env.BACKEND_URL || "http://157.173.125.29:9050"
).replace(/\/+$/, "");

export const config = {
  api: {
    bodyParser: false,
  },
};

async function readRawBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

export default async function handler(req, res) {
  try {
    const incomingUrl = new URL(req.url, "http://localhost");
    const targetPath = (incomingUrl.searchParams.get("path") || "").replace(
      /^\/+/,
      ""
    );
    incomingUrl.searchParams.delete("path");

    const qs = incomingUrl.searchParams.toString();
    const targetUrl = `${BACKEND_BASE_URL}/api/${targetPath}${
      qs ? `?${qs}` : ""
    }`;

    const forwardHeaders = {};
    for (const [key, value] of Object.entries(req.headers)) {
      const lower = key.toLowerCase();
      if (
        lower === "host" ||
        lower === "origin" ||
        lower === "referer" ||
        lower === "connection" ||
        lower === "content-length" ||
        lower === "accept-encoding"
      ) {
        continue;
      }
      if (value !== undefined) {
        forwardHeaders[key] = Array.isArray(value) ? value.join(", ") : value;
      }
    }

    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const body = hasBody ? await readRawBody(req) : undefined;

    const upstream = await fetch(targetUrl, {
      method: req.method,
      headers: forwardHeaders,
      body,
      redirect: "manual",
    });

    // Forward response headers, stripping hop-by-hop headers and cookie Domain
    const skipResponseHeaders = new Set([
      "content-encoding",
      "content-length",
      "transfer-encoding",
      "connection",
      "set-cookie",
    ]);

    upstream.headers.forEach((value, key) => {
      if (!skipResponseHeaders.has(key.toLowerCase())) {
        res.setHeader(key, value);
      }
    });

    const rawSetCookies =
      typeof upstream.headers.getSetCookie === "function"
        ? upstream.headers.getSetCookie()
        : [];

    if (rawSetCookies.length > 0) {
      const rewrittenCookies = rawSetCookies.map((cookie) =>
        cookie.replace(/;\s*Domain=[^;]+/gi, "")
      );
      res.setHeader("Set-Cookie", rewrittenCookies);
    }

    const responseBuffer = Buffer.from(await upstream.arrayBuffer());
    res.status(upstream.status).send(responseBuffer);
  } catch (error) {
    console.error("Proxy error:", error);
    res.status(502).json({
      success: false,
      message: "Failed to reach Afkit v1 backend server",
    });
  }
}
