"use client";

import {
  MessageType,
  setSelectedFor,
  setSelectionFor,
  starMsg,
  unstarMsg,
  updateMessagePin,
  updateMessageReactions,
} from "@/redux/slices/ChatSlice";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { formatRelativeDate, formatTimeToAmPm } from "@/utils/dateFormats";
import {
  Check,
  CheckCheck,
  ChevronDown,
  ClockFading,
  LoaderCircle,
  Pin,
  Star,
} from "lucide-react";
import { RefObject, useContext, useEffect, useMemo, useRef, useState } from "react";
import AttachmentGrid from "./AttachmentGrid";
import MessageListMenu from "./MessageListMenu";
import useApi from "@/hooks/useApi";
import toast from "react-hot-toast";
import { handleDeleteMessage } from "@/services/MessageDelete";
import { playMessageSound } from "@/services/MessageAudio";
import { MessageActionsContext } from "./MessageActionsContext";
import { messageText, ReplyPreview } from "./ReplyPreview";
import MessageActionDialog, { reactionChoices, type ReactionEmoji } from "./MessageActionDialog";

type ReactionUpdate = { id: string; reactions: NonNullable<MessageType["reactions"]>; reactionRevision: number };
type PinUpdate = { id: string; pinned: boolean };
type ReportResponse = { success: boolean };

export default function MessageList() {
  const selectedContact = useAppSelector((store) => store.chat.selectedContact);
  const sectionRef = useRef<HTMLDivElement>(null);
  const [sectionWidth, setSectionWidth] = useState<number>(0);
  const messages = useMemo(() => {
    return (selectedContact?.messages ?? []).reduce(
      (acc: Record<string, MessageType[]>, item) => {
        const dateObj = new Date(item.createdAt);

        // Group using the local calendar date
        const date = [
          dateObj.getFullYear(),
          String(dateObj.getMonth() + 1).padStart(2, "0"),
          String(dateObj.getDate()).padStart(2, "0"),
        ].join("-");

        if (!acc[date]) {
          acc[date] = [];
        }

        acc[date].push(item);
        return acc;
      },
      {},
    );
  }, [selectedContact?.messages]);
  const byId = useMemo(() => new Map(selectedContact?.messages.map((item) => [item._id, item])), [selectedContact?.messages]);

  useEffect(() => {
    if (!sectionRef.current) return;
    const observer = new ResizeObserver((entries) => {
      for (let entry of entries) {
        setSectionWidth(entry.contentRect.width);
      }
    });
    observer.observe(sectionRef.current);
    return () => {
      observer.disconnect();
    };
  }, [selectedContact?._id]);

  if (!selectedContact) return null;

  return (
    <section
      ref={sectionRef}
      className="flex flex-col gap-1 w-full py-4 sm:py-8 grow justify-end-safe"
    >
      {Object.entries(messages).map(([date, msgs]) => (
        <div
          key={`selectedMessage/date/${date}`}
          className="flex flex-col w-full"
        >
          <small className="bg-bgsec self-center sticky top-2 px-3 py-0.5 z-10 my-2 rounded-full">
            {formatRelativeDate(date)}
          </small>

          {msgs.map((item) => (
            <MessageBody
              sectionRef={sectionRef}
              key={`message/${item._id}`}
              item={item}
              replyTarget={item.replyToId ? byId.get(item.replyToId) : undefined}
              contactName={selectedContact.name}
              sectionWidth={sectionWidth}
            />
          ))}
        </div>
      ))}

      <div id="scrollToMessage" style={{ scrollMarginBottom: "100px" }}></div>
    </section>
  );
}

const MessageBody = ({
  item,
  replyTarget,
  contactName,
  sectionWidth,
  sectionRef,
}: {
  item: MessageType;
  replyTarget?: MessageType;
  contactName: string;
  sectionWidth: number;
  sectionRef: RefObject<HTMLDivElement | null>;
}) => {
  const messageRef = useRef<HTMLDivElement>(null);
  const downRef = useRef<HTMLButtonElement>(null);
  const attachment = item?.attachments || [];
  const attachmentLength = attachment?.length;
  const userID = useAppSelector((store) => store.user.userInfo?._id);
  const { selectedFor, selectionFor } = useAppSelector((store) => store.chat);
  const [options, setOptions] = useState<boolean>(false);
  const [dialogAction, setDialogAction] = useState<"reaction" | "report" | null>(null);
  const selected = selectionFor.includes(item._id);
  const deleted = Boolean(item.deletedFor || item.deletedForEveryone || item.inTrash);
  const text = messageText(item);
  const actions = useContext(MessageActionsContext);
  const dispatch = useAppDispatch();
  const { sendRequest: StarRequest, loading: StarLoading } = useApi();
  const { sendRequest: saveMessageAction, loading: actionPending } = useApi<ReactionUpdate | PinUpdate | ReportResponse>();
  const ownReaction = item.reactions?.find(({ userId }) => userId === userID)?.emoji;
  const canReport = Boolean(userID && item.receiver_id === userID && item.sender_id !== userID);
  const react = async (emoji: ReactionEmoji | null) => {
    if (deleted) return "This message is unavailable.";
    const response = await saveMessageAction(`api/message/${item._id}/reaction`, "PATCH", { emoji });
    const data = response.data;
    if (!response.success || !data || !("reactions" in data)) return response.error || "Couldn't update the reaction.";
    dispatch(updateMessageReactions(data));
    return null;
  };
  const pin = async () => {
    if (deleted || actionPending) return;
    const response = await saveMessageAction(`api/message/${item._id}/pin`, "PATCH", { pinned: !item.pinned });
    const data = response.data;
    if (!response.success || !data || !("pinned" in data)) {
      toast.error(response.error || "Couldn't update the pinned message.");
      return;
    }
    dispatch(updateMessagePin(data));
    toast.success(data.pinned ? "Message pinned for you" : "Message unpinned");
  };
  const report = async (reason: string) => {
    if (deleted || !canReport) return "This message is unavailable.";
    const response = await saveMessageAction(`api/message/${item._id}/report`, "POST", { reason });
    if (!response.success || !response.data || !("success" in response.data) || !response.data.success) {
      return response.error || "Couldn't submit the report.";
    }
    toast.success("Report submitted");
    return null;
  };
  const select = () => {
    dispatch(setSelectedFor(true));
    if (!selected) dispatch(setSelectionFor(item._id));
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Message copied");
    } catch {
      toast.error("Couldn't copy the message.");
    }
  };
  const handleUnStar = async () => {
    if (!item.starred) return;
    try {
      await StarRequest(`api/message/unstar/${item._id}`).then((result) => {
        const data = result.data as { message?: string; status: boolean };
        if (result && result.success && data.status) {
          dispatch(unstarMsg({ id: item._id }));
          toast.success("Message UnStarred");
        } else {
          const msg = data.message || "Failed to UnStar";
          throw new Error(msg);
        }
      });
    } catch (error) {
      let msg = "Failed to UnStar";
      if (error instanceof Error) {
        msg = error.message;
      }
      toast.error(msg);
    }
  };
  const handleStar = async () => {
    if (item.starred) return;
    try {
      await StarRequest(`api/message/star/${item._id}`).then((result) => {
        const data = result.data as { message?: string; status: boolean };
        if (result && result.success && data.status) {
          dispatch(starMsg({ id: item._id }));
          playMessageSound("starred");
          toast.success("Message Starred");
        } else {
          const msg = data?.message || "Failed to Star";
          throw new Error(msg);
        }
      });
    } catch (error) {
      let msg = "Failed to Star";
      if (error instanceof Error) {
        msg = error.message;
      }
      toast.error(msg);
    }
  };
  const { handleDelete, loading: deleteLoading } = handleDeleteMessage();
  return (
    <div
      onContextMenu={(e) => {
        if (selectedFor) return;
        e.stopPropagation();
        e.preventDefault();
        setOptions(true);
      }}
      className={`w-full flex flex-nowrap gap-2 py-0.5 ${item.sender_id === userID && "justify-end"} ${selected && selectedFor && "bg-bgsec/70"} ${selectedFor && "hover:bg-bgsec/70 active:bg-bgsec/70 cursor-pointer"} px-4 sm:px-8 lg:px-16 ${deleteLoading && selectionFor.includes(item._id) && "animate-pulse [animation-duration:0.5s]"}`}
      onClick={() => {
        if (selectedFor) dispatch(setSelectionFor(item._id));
      }}
    >
      {selectedFor && (
        <div
          className={`${item.sender_id === userID && "grow"} flex items-center`}
        >
          <input type="checkbox" checked={selected} aria-label="Select message" className="size-4 accent-pri"
            onClick={(event) => event.stopPropagation()} onChange={() => dispatch(setSelectionFor(item._id))} />
        </div>
      )}
      <div
        ref={messageRef}
        id={`message/${item._id}`}
        tabIndex={-1}
        className={`relative group rounded-md border border-chat-outline flex flex-col flex-nowrap items-center max-w-8/10 ${
          item.sender_id === userID
            ? "bg-chat-out"
            : "bg-chat-in"
        }`}
      >
        {!deleted && (item.forwarded || item.replyToId) && (
          <div className="w-full min-w-0 space-y-1 px-1.5 pt-1.5">
            {item.forwarded && <p className="px-1 text-xs italic text-txsec">Forwarded</p>}
            {item.replyToId && <ReplyPreview
              target={replyTarget}
              preview={item.replyPreview}
              userId={userID}
              contactName={contactName}
              onJump={replyTarget && !selectedFor ? () => {
                const original = document.getElementById(`message/${item.replyToId}`);
                if (!original) return;
                original.scrollIntoView({ block: "center" });
                original.focus({ preventScroll: true });
              } : undefined}
            />}
          </div>
        )}
        {attachment && attachmentLength > 0 && (
          <AttachmentGrid
            ephemeral={Boolean(item.expiresAt)}
            attachment={attachment}
            attachmentLength={attachmentLength}
            sectionWidth={sectionWidth}
            hideOptions={() => {
              setOptions(false);
            }}
          />
        )}
        <div className="flex flex-nowrap w-full py-0.5 px-1.5 mt-1">
          {text && <p className={`min-w-0 wrap-break-word whitespace-pre-wrap pb-1 text-xs sm:text-sm md:text-base ${deleted ? "text-txsec" : ""}`}>{text}</p>}
          <div className="ml-2 -mb-0.5 flex flex-nowrap grow justify-end items-end whitespace-nowrap">
            {!deleted && item.expiresAt && <span className="mr-1 pb-0.5 text-txsec" title={`Disappears ${new Date(item.expiresAt).toLocaleString()}`}>
              <ClockFading size={11} aria-hidden /><span className="sr-only">Disappearing message</span>
            </span>}
            {!deleted && item.pinned && <span className="mr-1 flex pb-0.5 text-pri" title="Pinned for you"><Pin size={11} aria-hidden /><span className="sr-only">Pinned for you</span></span>}
            <small className="text-txsec text-[10px] mr-1">
              {formatTimeToAmPm(item.createdAt)}
            </small>
            {StarLoading ? (
              <div className="flex items-center px-0.5 pb-1">
                <LoaderCircle size={8} className="animate-spin" />
              </div>
            ) : (
              item.starred && (
                <div
                  className="flex items-center pb-1 px-0.5 cursor-pointer"
                  onClick={handleUnStar}
                >
                  <Star fill="yellow" size={8} />
                </div>
              )
            )}
            {item.sender_id === userID &&
              !item.deletedFor &&
              (item.seen === "unseen" ? (
                <Check size={14} className="size-3 text-txsec" />
              ) : item.seen === "seen" ? (
                <CheckCheck size={14} className="size-3 text-read-receipt" />
              ) : (
                <CheckCheck size={14} className="size-3 text-txsec" />
              ))}
          </div>
        </div>
        {!deleted && Boolean(item.reactions?.length) && (
          <div className="flex w-full flex-wrap gap-1 px-1.5 pb-1.5">
            {reactionChoices.map(({ emoji, label }) => {
              const count = item.reactions?.filter((reaction) => reaction.emoji === emoji).length ?? 0;
              if (!count) return null;
              return (
                <button
                  key={emoji}
                  type="button"
                  disabled={selectedFor || actionPending}
                  aria-label={`${label} reaction, ${count}`}
                  aria-pressed={ownReaction === emoji}
                  className="inline-flex items-center gap-1 rounded-full border border-borderhl/35 bg-bgsec/70 px-1.5 py-0.5 text-xs hover:bg-bgsec focus-visible:outline-2 focus-visible:outline-pri aria-pressed:border-pri/65"
                  onClick={async (event) => {
                    event.stopPropagation();
                    const error = await react(ownReaction === emoji ? null : emoji);
                    if (error) toast.error(error);
                  }}
                >
                  <span aria-hidden>{emoji}</span>
                  <span aria-hidden>{count}</span>
                </button>
              );
            })}
          </div>
        )}
        {!selectedFor && <div className={`absolute -top-1.5 -right-1 ${options ? "" : "pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100 focus-within:opacity-100"}`}>
          <button
            ref={downRef}
            type="button"
            aria-label="Message actions"
            aria-expanded={options}
            className="rounded-full p-1 text-txsec hover:text-txpri cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              setOptions((prev) => !prev);
            }}
          >
            <ChevronDown size={14} aria-hidden />
          </button>
        </div>}
        {options && !selectedFor && (
          <MessageListMenu
            deleted={deleted}
            options={options}
            messageRef={messageRef}
            setOptions={setOptions}
            sectionRef={sectionRef}
            downRef={downRef}
            starred={item.starred}
            handleStar={item.starred ? handleUnStar : handleStar}
            handleReply={actions?.canReply ? () => actions.reply(item._id) : undefined}
            handleCopy={text ? copy : undefined}
            handleForward={actions ? () => actions.forward([item._id]) : undefined}
            handleSelect={select}
            handleReact={actionPending ? undefined : () => setDialogAction("reaction")}
            handlePin={actionPending ? undefined : pin}
            handleReport={canReport && !actionPending ? () => setDialogAction("report") : undefined}
            pinned={item.pinned}
            handleDelete={() => handleDelete([item._id])}
          />
        )}
      </div>
      {!deleted && dialogAction && <MessageActionDialog
        kind={dialogAction}
        ownReaction={ownReaction}
        onClose={() => setDialogAction(null)}
        onReact={react}
        onReport={report}
        returnFocus={downRef}
      />}
    </div>
  );
};
