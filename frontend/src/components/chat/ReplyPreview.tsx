import type { MessageType } from "@/redux/slices/ChatSlice";

export function messageText(message: MessageType) {
  return message.content || (message.attachments?.length === 1 ? message.attachments[0].message : "") || "";
}

export function ReplyPreview({ target, preview, userId, contactName, onJump }: {
  target?: MessageType;
  preview?: MessageType["replyPreview"];
  userId?: string;
  contactName: string;
  onJump?: () => void;
}) {
  const quote = target ? (target.deletedFor || target.deletedForEveryone || target.inTrash ? undefined : {
    senderId: target.sender_id,
    content: messageText(target),
    hasAttachments: Boolean(target.attachments?.length),
  }) : preview;
  const contents = quote ? (
    <>
      <span className="block truncate text-xs font-semibold text-pri">{quote.senderId === userId ? "You" : contactName}</span>
      <span className="block truncate text-xs text-txsec">{quote.content || (quote.hasAttachments ? "Attachment" : "Message")}</span>
    </>
  ) : <span className="text-xs text-txsec">Original message unavailable</span>;
  const className = "min-w-0 w-full rounded-lg border-l-2 border-pri bg-bgpri/15 px-2.5 py-1.5 text-left";
  return quote && onJump
    ? <button type="button" className={className} onClick={onJump} aria-label="Go to original message">{contents}</button>
    : <div className={className}>{contents}</div>;
}
