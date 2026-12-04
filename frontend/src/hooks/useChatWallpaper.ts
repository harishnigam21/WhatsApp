import { useSyncExternalStore } from "react";

const wallpaperChanged = "chat-wallpaper-changed";

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(wallpaperChanged, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(wallpaperChanged, onChange);
  };
}

const emptyWallpaper = () => null;

export function useChatWallpaper(owner?: string, contact?: string) {
  const key = owner && contact ? `chat-wallpaper:${owner}:${contact}` : null;
  const image = useSyncExternalStore(subscribe, () => {
    try {
      return key ? localStorage.getItem(key) : null;
    } catch {
      return null;
    }
  }, emptyWallpaper);

  const save = (wallpaper: string | null) => {
    if (!key) throw new Error("Sign in to save a chat wallpaper.");
    try {
      if (wallpaper) localStorage.setItem(key, wallpaper);
      else localStorage.removeItem(key);
    } catch {
      throw new Error("Couldn’t update the wallpaper in this browser’s storage.");
    }
    window.dispatchEvent(new Event(wallpaperChanged));
  };

  return { image, save };
}

export async function prepareChatWallpaper(file: File) {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 15 * 1024 * 1024) {
    throw new Error("Choose a JPG, PNG, or WebP image up to 15 MB.");
  }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas unavailable");
    context.fillStyle = "#808080";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.78);
  } catch {
    throw new Error("This image couldn’t be opened. Try a different photo.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
