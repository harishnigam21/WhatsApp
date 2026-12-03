import { refreshAccessToken, requestAuthenticatedApi } from "@/utils/authenticatedApi";

export const ICE_REFRESH_MARGIN_SECONDS = 120;
const STUN_CACHE_SECONDS = 300;
const REQUEST_TIMEOUT_MS = 5_000;
const ICE_PATH = "api/call/ice-servers";

export interface IceConfiguration {
  iceServers: RTCIceServer[];
  expiresAt: number | null;
  source: "turn" | "stun" | "fallback";
}

class IceAuthenticationError extends Error {
  constructor() {
    super("Your session expired. Sign in again to make a call.");
  }
}

export const isIceAuthenticationError = (error: unknown) =>
  error instanceof IceAuthenticationError;

export class IceRelayUnavailableError extends Error {
  constructor() {
    super("Forced TURN requires temporary relay credentials");
  }
}

const unixTime = () => Math.floor(Date.now() / 1000);
const iceUrl = /^(stuns?|turns?):([a-z0-9.-]+)(?::([0-9]{1,5}))?(?:\?transport=(udp|tcp))?$/i;
const hostLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function validUrl(value: unknown, kind: "stun" | "turn") {
  if (typeof value !== "string") return false;
  const match = iceUrl.exec(value);
  if (!match) return false;
  const [, scheme, host, port, transport] = match;
  if (!scheme.toLowerCase().startsWith(kind) || host.length > 253 ||
    !host.split(".").every((label) => hostLabel.test(label)) ||
    (port && (Number(port) < 1 || Number(port) > 65535))) return false;
  if (kind === "stun") return !transport;
  return scheme.toLowerCase() === "turns" ? transport === "tcp" : !!transport;
}

function parseConfiguration(value: unknown, userId: string): IceConfiguration {
  const invalid = () => new Error("Invalid ICE server response");
  if (!value || typeof value !== "object") throw invalid();
  const { success, iceServers, expiresAt } = value as Record<string, unknown>;
  if (success !== true || !Array.isArray(iceServers) || !iceServers.length ||
    !(expiresAt === null ||
      (typeof expiresAt === "number" && Number.isSafeInteger(expiresAt) && expiresAt > unixTime()))) {
    throw invalid();
  }

  let hasTurn = false;
  const servers: RTCIceServer[] = iceServers.map((server: unknown) => {
    if (!server || typeof server !== "object") throw invalid();
    const { urls, username, credential } = server as Record<string, unknown>;
    if (!Array.isArray(urls) || !urls.length) throw invalid();
    if (urls.every((url) => validUrl(url, "stun")) &&
      username === undefined && credential === undefined) return { urls };
    if (expiresAt !== null && urls.every((url) => validUrl(url, "turn")) &&
      typeof username === "string" && username.startsWith(`${expiresAt}:`) &&
      typeof credential === "string" && /^[A-Za-z0-9+/]{27}=$/.test(credential)) {
      if (username !== `${expiresAt}:${userId}`) throw new IceAuthenticationError();
      hasTurn = true;
      return { urls, username, credential };
    }
    throw invalid();
  });
  if (hasTurn !== (expiresAt !== null)) throw invalid();
  return { iceServers: servers, expiresAt, source: hasTurn ? "turn" : "stun" };
}

const isUnauthorized = (status: number) => [400, 401, 403, 404].includes(status);

interface IceRequest {
  controller: AbortController;
  timeout: ReturnType<typeof setTimeout>;
  promise: Promise<IceConfiguration>;
  cancelled: boolean;
}

export class IceConfigurationService {
  private userId: string | null = null;
  private userGeneration = 0;
  private cache?: { config: IceConfiguration; reusableUntil: number };
  private pending?: IceRequest;

  setUser(userId: string | null): void {
    if (userId === this.userId) return;
    this.userId = userId;
    this.userGeneration++;
    this.cache = undefined;
    this.cancelPending();
  }

  cancelPending(): void {
    const pending = this.pending;
    this.pending = undefined;
    if (pending) {
      pending.cancelled = true;
      clearTimeout(pending.timeout);
      pending.controller.abort();
    }
  }

  async get({ requireTurn = false, allowFallback = true } = {}): Promise<IceConfiguration> {
    const userId = this.userId;
    const userGeneration = this.userGeneration;
    if (!userId) throw new IceAuthenticationError();
    const cached = this.cache;
    let config: IceConfiguration;
    if (cached && cached.reusableUntil > unixTime()) {
      config = cached.config;
    } else {
      this.cache = undefined;
      const pending = this.pending ?? this.startRequest(userId);
      try {
        config = await pending.promise;
      } catch (error) {
        if (pending.cancelled || this.userGeneration !== userGeneration) throw error;
        if (isIceAuthenticationError(error)) throw error;
        if (requireTurn) throw new IceRelayUnavailableError();
        if (!allowFallback) throw error;
        return {
          iceServers: [{ urls: ["stun:stun.l.google.com:19302"] }],
          expiresAt: null,
          source: "fallback",
        };
      }
    }
    if (this.userGeneration !== userGeneration) {
      throw new Error("ICE configuration request cancelled");
    }
    if (requireTurn && config.source !== "turn") {
      throw new IceRelayUnavailableError();
    }
    return config;
  }

  private startRequest(userId: string) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const pending: IceRequest = {
      controller,
      timeout,
      cancelled: false,
      promise: this.fetchConfiguration(userId, controller.signal).then((config) => {
        if (this.pending !== pending || controller.signal.aborted) {
          throw new Error("ICE configuration request cancelled");
        }
        this.cache = {
          config,
          reusableUntil: config.expiresAt === null
            ? unixTime() + STUN_CACHE_SECONDS
            : config.expiresAt - ICE_REFRESH_MARGIN_SECONDS,
        };
        return config;
      }).finally(() => {
        clearTimeout(timeout);
        if (this.pending === pending) this.pending = undefined;
      }),
    };
    this.pending = pending;
    return pending;
  }

  private async fetchConfiguration(userId: string, signal: AbortSignal) {
    const request = () => requestAuthenticatedApi(ICE_PATH, { cache: "no-store", signal });
    let response = await request();
    signal.throwIfAborted();
    if (response.status === 401) {
      const refreshed = await refreshAccessToken(signal);
      if ([401, 403].includes(refreshed.status)) throw new IceAuthenticationError();
      if (!refreshed.ok) throw new Error("Could not refresh your session");
      signal.throwIfAborted();
      response = await request();
    }
    signal.throwIfAborted();
    if (isUnauthorized(response.status)) throw new IceAuthenticationError();
    if (!response.ok) throw new Error("ICE configuration is unavailable");
    return parseConfiguration(await response.json(), userId);
  }
}

export const iceConfigurationService = new IceConfigurationService();
