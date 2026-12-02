export const requestAuthenticatedApi = (path: string, init: RequestInit = {}) =>
  fetch(`/api/proxy/${path}`, { ...init, credentials: "include" });

export const refreshAccessToken = (signal?: AbortSignal) =>
  fetch(`${process.env.NEXT_PUBLIC_BACKEND_HOST}/api/auth/refresh`, {
    credentials: "include",
    cache: "no-store",
    signal,
  });
