import { mediaList } from "@/assets/scripts/mediaList";
import type { ChatPreference } from "@/redux/slices/ChatSlice";

export const chatThemes = [
  { id: "default", label: "Classic doodles", background: "bg-chat-canvas" },
  { id: "slate", label: "Slate linen", background: "bg-chat-slate" },
  { id: "plum", label: "Plum waves", background: "bg-chat-plum" },
] as const;

export function ChatWallpaper({ theme = "default", image }: {
  theme?: ChatPreference["theme"];
  image?: string | null;
}) {
  const preset = chatThemes.find(({ id }) => id === theme) ?? chatThemes[0];
  const cover = mediaList.wCover;
  return (
    <span aria-hidden className={`pointer-events-none absolute inset-0 ${preset.background}`}>
      {image ? (
        <span className="absolute inset-0 bg-cover bg-center" style={{
          backgroundImage: `linear-gradient(color-mix(in srgb, var(--color-chat-canvas) 58%, transparent), color-mix(in srgb, var(--color-chat-canvas) 58%, transparent)), url("${image}")`,
        }} />
      ) : preset.id === "default" ? (
        <span className="chat-wallpaper absolute inset-0 bg-contain bg-center bg-repeat opacity-10" style={{
          backgroundImage: `url(${typeof cover === "string" ? cover : cover.src})`,
        }} />
      ) : (
        <span className={`chat-texture-${preset.id} absolute inset-0`} />
      )}
    </span>
  );
}
