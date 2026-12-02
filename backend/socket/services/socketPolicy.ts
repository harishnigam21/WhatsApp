import type { IncomingMessage } from "node:http";
import type { TLSSocket } from "node:tls";

const parseOrigin = (value: string): URL | undefined => {
  try {
    const url = new URL(value);
    if ((url.protocol === "https:" || url.protocol === "http:") &&
      !url.username && !url.password && !value.includes("*") && value === url.origin) return url;
  } catch {
    return undefined;
  }
};

export const createSocketPolicy = (env: NodeJS.ProcessEnv) => {
  const defaults = env.NODE_ENV === "production" ? "" : "http://localhost:3000,http://127.0.0.1:3000";
  const origins = (env.SOCKET_IO_ALLOWED_ORIGINS ?? env.FRONTEND_HOST ?? defaults)
    .split(",").map((origin) => origin.trim().replace(/\/$/, ""));
  if (origins.some((origin) => !parseOrigin(origin))) {
    throw new Error("Configure SOCKET_IO_ALLOWED_ORIGINS with exact HTTP(S) origins");
  }
  const allowed = new Set(origins);
  const publicOrigin = env.SOCKET_IO_PUBLIC_ORIGIN;
  const publicUrl = publicOrigin ? parseOrigin(publicOrigin) : undefined;
  if (publicOrigin && (!publicUrl || !allowed.has(publicOrigin))) {
    throw new Error("SOCKET_IO_PUBLIC_ORIGIN must be an exact allowlisted origin");
  }

  const maxHttpBufferSize = Number(env.SOCKET_IO_MAX_PAYLOAD_BYTES ?? 4 * 1024 * 1024);
  if (!Number.isSafeInteger(maxHttpBufferSize) || maxHttpBufferSize < 128 * 1024 ||
    maxHttpBufferSize > 200 * 1024 * 1024) {
    throw new Error("SOCKET_IO_MAX_PAYLOAD_BYTES must be an integer between 131072 and 209715200");
  }

  const permits = (request: IncomingMessage): boolean => {
    const { origin, host, upgrade } = request.headers;
    if (origin !== undefined) return typeof origin === "string" && allowed.has(origin);

    // Some browsers omit Origin on same-origin polling GETs. Require browser
    // fetch metadata and match the actual public authority and scheme.
    if (upgrade || request.headers["sec-fetch-site"] !== "same-origin" || !host) return false;
    if (publicUrl) {
      return host === publicUrl.host &&
        request.headers["x-forwarded-proto"] === publicUrl.protocol.slice(0, -1);
    }
    const scheme = (request.socket as TLSSocket).encrypted ? "https" : "http";
    const authority = scheme + "://" + host;
    return allowed.has(authority);
  };

  return { origins: [...allowed], maxHttpBufferSize, permits };
};
