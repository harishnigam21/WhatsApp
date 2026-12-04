import { socket } from "@/redux/socketMiddleware";
import { requestAuthenticatedApi } from "@/utils/authenticatedApi";

type ResourceType = "image" | "video" | "raw";
export type UploadedAttachment = { public_id: string; resource_type: ResourceType; name: string; type: string; message: string };
export type UploadCredentials = {
  cloudName: string; apiKey: string; timestamp: number; signature: string;
  folder: string; publicId: string; tags: string; eval: string;
};
type UploadAsset = Pick<UploadedAttachment, "public_id" | "resource_type"> & { secure_url: string };

export async function attachmentAck<T>(event: string, payload: unknown, timeout: number, signal?: AbortSignal) {
  signal?.throwIfAborted();
  let abort: (() => void) | undefined;
  try {
    return await new Promise<T>((resolve, reject) => {
      if (!socket?.connected) {
        reject(new Error("Socket is not connected."));
        return;
      }
      abort = () => reject(signal?.reason);
      signal?.addEventListener("abort", abort, { once: true });
      socket.timeout(timeout).emit(event, payload, (transportError: Error | null, error: Error | null,
        response?: T & { success: boolean; message?: string }) => {
        if (transportError || error || !response?.success) {
          reject(new Error(response?.message || (transportError ? "The upload response timed out or disconnected." : "The attachment request failed.")));
          return;
        }
        resolve(response);
      });
    });
  } finally {
    if (abort) signal?.removeEventListener("abort", abort);
  }
}

export async function cancelAttachmentBatch(id: string) {
  try {
    const response = await requestAuthenticatedApi(`api/message/uploads/${id}`, {
      method: "DELETE", signal: AbortSignal.timeout(7000),
    });
    if (response.ok) {
      const { status } = await response.json();
      if (status === "cancelled" || status === "sent") return status;
    }
  } catch {
    // The backend expiry worker handles a cancellation request that could not reach the server.
  }
  return "scheduled";
}

export async function uploadAttachment(file: File, credentials: UploadCredentials, signal: AbortSignal, progress: (value: number) => void) {
  signal.throwIfAborted();
  const request = new XMLHttpRequest();
  const abort = () => request.abort();
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await new Promise<UploadAsset>((resolve, reject) => {
      const data = new FormData();
      data.append("file", file);
      data.append("api_key", credentials.apiKey);
      data.append("timestamp", String(credentials.timestamp));
      data.append("signature", credentials.signature);
      data.append("folder", credentials.folder);
      data.append("public_id", credentials.publicId);
      data.append("overwrite", "false");
      data.append("eval", credentials.eval);
      data.append("tags", credentials.tags);
      data.append("overwrite", "false");

      request.upload.onprogress = (event) => {
        if (event.lengthComputable) progress(Math.round(event.loaded / event.total * 100));
      };
      request.onload = () => {
        const asset = request.response;
        if (request.status >= 200 && request.status < 300 && typeof asset?.secure_url === "string" &&
          typeof asset.public_id === "string" && ["image", "video", "raw"].includes(asset.resource_type)) {
          progress(100);
          resolve(asset);
        } else {
          reject(new Error(asset?.error?.message || "Attachment upload failed."));
        }
      };
      request.onerror = () => reject(new Error("Network error during attachment upload."));
      request.ontimeout = () => reject(new Error("Attachment upload timed out."));
      request.onabort = () => reject(new DOMException("Attachment upload cancelled.", "AbortError"));
      request.open("POST", `https://api.cloudinary.com/v1_1/${credentials.cloudName}/auto/upload`);
      request.responseType = "json";
      request.timeout = 5 * 60_000;
      request.send(data);
    });
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
