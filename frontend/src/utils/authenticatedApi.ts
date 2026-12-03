export const requestAuthenticatedApi = (path: string, init: RequestInit = {}) =>
  fetch(`/api/proxy/${path}`, { ...init, credentials: "include" });

let pendingRefresh: Promise<Response> | undefined;

export async function refreshAccessToken(signal?: AbortSignal) {
  signal?.throwIfAborted();
  pendingRefresh ??= fetch(`${process.env.NEXT_PUBLIC_BACKEND_HOST}/api/auth/refresh`, {
    credentials: "include", cache: "no-store", signal: AbortSignal.timeout(5000),
  }).finally(() => { pendingRefresh = undefined; });
  const response = await pendingRefresh;
  signal?.throwIfAborted();
  return response.clone();
}
