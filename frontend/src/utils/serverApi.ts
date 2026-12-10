import { redirect } from "next/navigation";
import { cookies } from "next/headers";

export async function serverFetch<T>(
  url: string,
  method?: string,
  body?: unknown,
  customHeaders?: Record<string, string>,
): Promise<{ success: boolean; data: T | null; status: number; errorData?: unknown }> {
  const cookieStore = await cookies();
  const token = cookieStore.get("actk")?.value || "";
  const jwt = cookieStore.get("jwt")?.value || null;
  const headers = new Headers(customHeaders);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (!headers.has("Content-Type"))
    headers.set("Content-Type", "application/json");

  const response = await fetch(`${process.env.NEXT_PUBLIC_BACKEND_HOST}/${url}`, {
    method, headers, cache: "no-store", signal: AbortSignal.timeout(8000),
    credentials: "include", body: body instanceof FormData ? body : body ? JSON.stringify(body) : null,
  }).catch(() => null);
  if (!response) return { success: false, data: null, status: 503 };
  const modResponse = await response.json().catch(() => null);
  if (response.ok) {
    if (!modResponse) return { success: false, data: null, status: 503 };
    return { success: true, data: modResponse, status: response.status };
  }
  if (!jwt && modResponse?.issue === "not verified") {
    redirect("/login");
  }

  return { success: false, data: null, status: response.status, errorData: modResponse };
}
