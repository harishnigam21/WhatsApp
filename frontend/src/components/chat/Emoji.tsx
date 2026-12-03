import { useUnFocus } from "@/hooks/useUnFocus";
import type { EmojiClickData } from "emoji-picker-react";
import dynamic from "next/dynamic";
import { useRef } from "react";
const EmojiPicker = dynamic(() => import("emoji-picker-react").then(({ default: Picker, Theme }) =>
  function DarkPicker({ onEmojiClick }: { onEmojiClick: (event: EmojiClickData) => void }) {
    return <Picker theme={Theme.DARK} onEmojiClick={onEmojiClick} />;
  }), { ssr: false, loading: () => <p className="p-3">Loading emojis…</p> });

interface EmojiProps {
  setMessage: React.Dispatch<React.SetStateAction<string>>;
  showPicker: boolean;
  setShowPicker: React.Dispatch<React.SetStateAction<boolean>>;
}

export default function Emoji({
  setMessage,
  showPicker,
  setShowPicker,
}: EmojiProps) {
  const onEmojiClick = (emojiData: EmojiClickData): void => {
    setMessage((prev) => prev + emojiData.emoji);
  };
  const emojiRef = useRef<HTMLDivElement>(null);
  useUnFocus("na", setShowPicker, emojiRef);

  return (
    showPicker && (
      <div ref={emojiRef} className="absolute bottom-0 left-5">
        <EmojiPicker onEmojiClick={onEmojiClick} />
      </div>
    )
  );
}
