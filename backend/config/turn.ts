export type TurnConfig =
  | { status: "disabled" | "invalid" }
  | {
      status: "enabled";
      host: string;
      port: number;
      tlsPort: number;
      sharedSecret: string;
      ttlSeconds: number;
    };

const hostLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

const readPositiveInteger = (value: string | undefined) =>
  value && /^[0-9]+$/.test(value) ? Number(value) : NaN;

export const readTurnConfig = (env: NodeJS.ProcessEnv): TurnConfig => {
  if (env.TURN_ENABLED === undefined || env.TURN_ENABLED === "false") {
    return { status: "disabled" };
  }
  if (env.TURN_ENABLED !== "true") return { status: "invalid" };

  const host = env.TURN_HOST;
  const port = readPositiveInteger(env.TURN_PORT);
  const tlsPort = readPositiveInteger(env.TURN_TLS_PORT);
  const sharedSecret = env.TURN_SHARED_SECRET;
  const ttlSeconds = readPositiveInteger(env.TURN_CREDENTIAL_TTL_SECONDS);

  if (
    !host ||
    host.length > 253 ||
    !host.split(".").every((label) => hostLabel.test(label)) ||
    !(port >= 1 && port <= 65535) ||
    !(tlsPort >= 1 && tlsPort <= 65535) ||
    !sharedSecret?.trim() ||
    ttlSeconds <= 0 ||
    !Number.isSafeInteger(Math.floor(Date.now() / 1000) + ttlSeconds)
  ) {
    return { status: "invalid" };
  }

  return { status: "enabled", host, port, tlsPort, sharedSecret, ttlSeconds };
};
