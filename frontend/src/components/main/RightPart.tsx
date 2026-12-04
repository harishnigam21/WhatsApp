"use client";

import { ChatWallpaper } from "@/components/chat/ChatWallpaper";
import ForwardMessages from "@/components/chat/ForwardMessages";
import { MessageActionsContext } from "@/components/chat/MessageActionsContext";
import { ReplyPreview } from "@/components/chat/ReplyPreview";
import { useChatWallpaper } from "@/hooks/useChatWallpaper";
import useApi from "@/hooks/useApi";
import { sendText } from "@/redux/slices/SocketSlice";
import { useAppDispatch, useAppSelector } from "@/redux/Store";
import { lastSeen } from "@/utils/dateFormats";
import {
  EllipsisVertical,
  FaceSlightlySmiling,
  FileSpreadsheet,
  FileText,
  Mic,
  Paperclip,
  Search,
  Video,
  File as GenericFile,
  Headphones,
  ArrowLeft,
  X,
  Star,
  StarOff,
  Trash,
  Forward,
  Download,
  LoaderCircle,
  ChevronsUp,
} from "lucide-react";
import Image from "next/image";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { IoSendSharp } from "react-icons/io5";
import Emoji from "../chat/Emoji";
import AttachItems from "../chat/AttachItems";
import { FaFilePdf } from "react-icons/fa";
import { socket } from "@/redux/socketMiddleware";
import {
  addSenderMessage,
  clearSelectedContact,
  clearSelectedFileIndex,
  clearSelectionFor,
  MessageType,
  setSelectedFileIndex,
  setSelectedFor,
  starMsg,
  unstarMsg,
} from "@/redux/slices/ChatSlice";
import AttachmentSection from "./AttachmentSection";
import { cleanupOldMedia, getFromDB, saveToDB } from "@/utils/indexedDB";
import toast from "react-hot-toast";
import { SiVlcmediaplayer } from "react-icons/si";
import { updateMainLayout } from "@/redux/slices/LayoutSlice";
import { useRouter } from "next/navigation";
import { formatBytes } from "@/utils/formatBytes";
import RightPartMenu from "./RightPartMenu";
import CallTestPanel from "../call/CallTestPanel";
import ConversationAudioCallButton from "../call/ConversationAudioCallButton";
import RightPartPane from "./RightPartPane";
const noPendingText = {};
import { handleDeleteMessage } from "@/services/MessageDelete";
import ContactInfo, { type ContactInfoView } from "./ContactInfo";
import { NextMessages } from "@/services/NextMessages";
import { DocumentDraftContext } from "./DocumentDraft";
import InviteContact, { type InviteRecipient } from "../contact/InviteContact";
import { validatePhoneNumber } from "@/utils/validatePhoneNumber";
import { playMessageSound } from "@/services/MessageAudio";

export default function RightPart({
  children,
  inviteRecipient,
}: {
  children?: React.ReactNode;
  inviteRecipient?: InviteRecipient | null;
}) {
  const optionItem = [
    { icon: Video, name: "Video Call" },
    { icon: Search, name: "Search" },
  ];
  const selectedContact = useAppSelector((store) => store.chat.selectedContact);
  const outbox = useAppSelector((store) => store.socket.outbox ?? noPendingText);
  const userId = useAppSelector((store) => store.user.userInfo?._id);
  const { mainLayout, inviteTemplate } = useAppSelector(
    (store) => store.layout,
  );
  const [sendDisable, setSendDisable] = useState<boolean>(false);
  const [showPicker, setShowPicker] = useState<boolean>(false);
  const [showAttachOptions, setShowAttachOptions] = useState<boolean>(false);
  const [switchTextArea, setSwitchTextArea] = useState<boolean>(false);
  const [contactInfo, setContactInfo] = useState<boolean>(false);
  const [contactInfoEntry, setContactInfoEntry] = useState<{ view: ContactInfoView; revision: number; contactId: string }>({
    view: "summary", revision: 0, contactId: "",
  });
  const preference = useAppSelector((state) => selectedContact ? state.chat.preferences?.[selectedContact._id] : undefined);
  const chatTheme = preference?.theme;
  const wallpaper = useChatWallpaper(userId, selectedContact?._id);
  const [input, setInput] = useState<string>("");
  const [reply, setReply] = useState<{ contactId: string; id: string } | null>(null);
  const [forward, setForward] = useState<{ contactId: string; ids: string[] } | null>(null);
  const [starring, setStarring] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const { sendRequest: changeStar } = useApi<{ ids: string[]; starred: boolean }>();
  const [files, setFiles] = useState<
    { file: File; URL: string; message: string }[]
  >([]);
  const [activeTransferFiles, setActiveTransferFiles] = useState<
    Record<
      string,
      { status: "start" | "loading" | "stop" | "error"; progress: number }
    >
  >({});
  const selectedFor = useAppSelector((store) => store.chat.selectedFor);
  const selectionFor = useAppSelector((store) => store.chat.selectionFor);
  const { handleNextMessages, loading: nextLoading } = NextMessages();
  const [loading, setLoading] = useState<boolean>(false);
  const [options, setOptions] = useState<boolean>(false);
  const MessageAreaRef = useRef<HTMLDivElement>(null);
  const messageContentRef = useRef<HTMLDivElement>(null);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const hasUserScrolledForLoad = useRef(false);
  const lastAutoFillPage = useRef<{ contactId: string; cursor: string } | null>(null);
  const followLatest = useRef(true);
  const lastScrollTop = useRef(0);
  const contactId = selectedContact?._id;
  const documentDraft = useContext(DocumentDraftContext);
  useEffect(() => {
    const draft = documentDraft?.current;
    if (!documentDraft || !draft || !contactId || !userId) return;
    documentDraft.current = null;
    if (draft.owner !== userId || draft.recipient !== contactId) return;
    const staged = draft.files.map((file) => ({ file, URL: URL.createObjectURL(file), message: "" }));
    setFiles((current) => [...current, ...staged]);
  }, [contactId, documentDraft, userId]);
  const olderCursor = selectedContact?.next;
  const latestMessage = selectedContact?.messages.at(-1);
  const latestMessageId = latestMessage?._id;
  const latestMessageSenderId = latestMessage?.sender_id;
  const pendingMessages = Object.values(outbox).filter((item) => item.receiverId === contactId);
  const latestPendingId = pendingMessages.at(-1)?.id;
  const dispatch = useAppDispatch();
  const router = useRouter();
  const activeReply = reply?.contactId === contactId ? reply : null;
  const replyTarget = activeReply ? selectedContact?.messages.find(({ _id }) => _id === activeReply.id) : undefined;
  const replyToId = replyTarget && !replyTarget.deletedFor && !replyTarget.deletedForEveryone && !replyTarget.inTrash
    ? replyTarget._id : undefined;
  const selectedMessages = selectedFor ? selectedContact?.messages.filter((message) =>
    selectionFor.includes(message._id) && !message.deletedFor && !message.deletedForEveryone && !message.inTrash) ?? [] : [];
  const openForward = (ids: string[]) => {
    if (!ids.length || !contactId) return;
    if (ids.length > 20) {
      toast.error("Forward up to 20 messages at a time.");
      return;
    }
    setForward({ contactId, ids });
  };
  const startReply = (id: string) => {
    if (!contactId || preference?.blocked) return;
    setReply({ contactId, id });
    document.getElementById("messageInput")?.focus({ preventScroll: true });
  };
  const starSelected = async (starred: boolean) => {
    if (starring) return;
    const candidates = selectedMessages.filter((message) => Boolean(message.starred) !== starred);
    if (!candidates.length) return;
    setStarring(true);
    let succeeded = 0;
    try {
      for (let start = 0; start < candidates.length; start += 100) {
        const ids = candidates.slice(start, start + 100).map(({ _id }) => _id);
        const result = await changeStar("api/message/stars", "PATCH", { ids, starred });
        if (!result.success || !Array.isArray(result.data?.ids)) continue;
        for (const id of result.data.ids) dispatch(starred ? starMsg({ id }) : unstarMsg({ id }));
        succeeded += result.data.ids.length;
      }
      if (succeeded > 0 && starred) playMessageSound("starred");
      if (succeeded < candidates.length) toast.error(starred ? "Some messages couldn't be starred." : "Some messages couldn't be unstarred.");
    } finally {
      setStarring(false);
    }
  };
  const downloadSelected = async () => {
    if (downloading) return;
    setDownloading(true);
    let failures = 0;
    try {
      for (const attachment of selectedMessages.flatMap((message) => message.attachments ?? [])) {
        try {
          let blob = (await getFromDB(attachment.url).catch(() => undefined))?.blob;
          if (!blob) {
            const response = await fetch(attachment.url);
            if (!response.ok) throw new Error("Download failed");
            blob = await response.blob();
          }
          const url = URL.createObjectURL(blob);
          const link = document.createElement("a");
          link.href = url;
          link.download = attachment.name || "attachment";
          link.click();
          window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch {
          failures++;
        }
      }
      if (failures) toast.error("Some attachments couldn't be downloaded.");
    } finally {
      setDownloading(false);
    }
  };

  const handleSendMessage = async () => {
    if (loading) return;
    if (activeReply && !replyToId) {
      toast.error("The original message is unavailable. Cancel the reply to send a new message.");
      return;
    }
    const content = input.trim();
    if (files.length === 0) {
      if (!content || !selectedContact) return;
      if (content.length > 5000) {
        toast.error("Messages can contain up to 5,000 characters.");
        return;
      }
    }
    const attachmentSize: number =
      Number(process.env.NEXT_PUBLIC_ATTACHMENT_SIZE) || 10485760;
    const overSizeFile = files.filter(
      (file) => file.file.size > attachmentSize,
    );
    if (overSizeFile && overSizeFile.length > 0) {
      toast.error(`No file should be more than ${formatBytes(attachmentSize)}`);
      return;
    }
    followLatest.current = true;

    type UploadPayloadResponse = {
      success: boolean;
      signature: string;
      timestamp: string | number;
      apiKey: string;
      cloudName: string;
      folder: string;
      publicId: string;
      message?: string;
      eval: string;
    };

    type CloudinaryUploadResponse = {
      secure_url: string;
      public_id: string;
      resource_type: string;
      format: string;
      original_filename?: string;
      created_at: string;
      bytes: number;
      tags?: string[];
    };

    type FileMessageResponse = {
      success: boolean;
      message?: string;
      messageData?: MessageType;
      receiverDetail: {
        _id: string;
        name: string;
        pic: string;
        lastSeen: Date;
        fullPhone: string;
      };
      parent?: string;
    };

    const emitWithAck = <T,>(event: string, payload: unknown): Promise<T> => {
      return new Promise<T>((resolve, reject) => {
        if (!socket?.connected) {
          reject(new Error("Socket is not connected."));
          return;
        }

        socket.emit(event, payload, (err: Error | null, response: T) => {
          if (err) {
            reject(err);
            return;
          }

          if (!response) {
            reject(new Error(`No response received for ${event}.`));
            return;
          }

          resolve(response);
        });
      });
    };

    const uploadToCloudinary = (
      file: File,
      credentials: {
        cloudName: string;
        apiKey: string;
        timestamp: string;
        signature: string;
        folder: string;
        publicId: string;
        eval: string;
      },
      onProgress: (percentage: number) => void,
    ): Promise<any> => {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const formData = new FormData();

        formData.append("file", file);
        formData.append("api_key", credentials.apiKey);
        formData.append("timestamp", credentials.timestamp);
        formData.append("signature", credentials.signature);
        formData.append("folder", credentials.folder);
        formData.append("public_id", credentials.publicId);
        formData.append("eval", credentials.eval);
        formData.append("tags", "status_pending");

        xhr.upload.addEventListener("progress", (event) => {
          if (event.lengthComputable) {
            const percentage = Math.round((event.loaded / event.total) * 100);

            onProgress(percentage);
          }
        });

        xhr.addEventListener("load", () => {
          let response: any;

          try {
            response = JSON.parse(xhr.responseText);
          } catch {
            reject(new Error("Invalid Cloudinary response."));
            return;
          }

          if (xhr.status >= 200 && xhr.status < 300) {
            onProgress(100);
            resolve(response);
          } else {
            reject(
              new Error(
                response?.error?.message ?? "Cloudinary upload failed.",
              ),
            );
          }
        });

        xhr.addEventListener("error", () => {
          reject(new Error("Network error during Cloudinary upload."));
        });

        xhr.addEventListener("abort", () => {
          reject(new Error("Cloudinary upload was cancelled."));
        });

        xhr.addEventListener("timeout", () => {
          reject(new Error("Cloudinary upload timed out."));
        });

        xhr.open(
          "POST",
          `https://api.cloudinary.com/v1_1/${credentials.cloudName}/auto/upload`,
        );

        xhr.timeout = 0;
        xhr.send(formData);
      });
    };

    const uploadOneFile = async (
      file: (typeof files)[number],
      currentParent: string | null,
      changeParent: (id: string | null) => void,
      index: number,
    ) => {
      dispatch(setSelectedFileIndex(file.URL));
      const id = document.getElementById(`attached/item/preview/${index}`);
      id?.scrollIntoView({
        behavior: "smooth",
        inline: "center",
        block: "nearest",
      });
      setActiveTransferFiles((prev) => ({
        ...prev,
        [file.URL]: { status: "loading", progress: 0 },
      }));

      try {
        // 1. Request signed upload credentials.
        const credentials = await emitWithAck<UploadPayloadResponse>(
          "request-file-payload",
          {
            name: file.file.name,
            receiver: selectedContact?._id,
            size: file.file.size,
          },
        );
        if (!credentials.success) {
          throw new Error(
            credentials.message ?? "Could not prepare the upload.",
          );
        }

        const cloudinaryData = await uploadToCloudinary(
          file.file,
          {
            cloudName: credentials.cloudName,
            apiKey: credentials.apiKey,
            timestamp: String(credentials.timestamp),
            signature: credentials.signature,
            folder: credentials.folder,
            publicId: credentials.publicId,
            eval: credentials.eval,
          },
          (percentage) => {
            setActiveTransferFiles((prev) => ({
              ...prev,
              [file.URL]: {
                status: "loading",
                progress: percentage,
              },
            }));
          },
        );

        const data = cloudinaryData as CloudinaryUploadResponse;

        // 3. Prepare thumbnail and persist the original file.
        const thumbnail =
          data.resource_type === "image"
            ? data.secure_url.replace(
                "/upload/",
                "/upload/e_blur:1000,q_10,w_200/",
              )
            : null;
        await cleanupOldMedia();
        await saveToDB(
          data.secure_url,
          new Blob([file.file], { type: file.file.type }),
        );
        // 4. Create the message on the backend.
        // Send metadata, not the file buffer again.
        const toUpload = {
          sender_id: userId,
          receiver_id: selectedContact!._id,
          parent: currentParent,
          message: file.message,
          url: data.secure_url,
          thumbnail,
          public_id: data.public_id,
          type: file.file.type,
          resource_type: data.resource_type,
          format: data.format,
          name: data.original_filename ?? file.file.name,
          created_at: data.created_at,
          size: data.bytes,
          tags: data.tags ?? [],
          ...(index === 0 && { mainMessage: input, replyToId }),
        };
        const messageResponse = await emitWithAck<FileMessageResponse>(
          "upload-file",
          toUpload,
        );
        if (!messageResponse.success) {
          throw new Error(
            messageResponse.message ?? "Could not create the message.",
          );
        }

        // 5. Update Redux only after message creation succeeds.
        if (messageResponse.messageData) {
          changeParent(messageResponse?.parent || null);
          dispatch(
            addSenderMessage({
              data: messageResponse.messageData,
              localSend: true,
            }),
          );
        }

        setActiveTransferFiles((prev) => ({
          ...prev,
          [file.URL]: { status: "stop", progress: 100 },
        }));

        return messageResponse;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Upload failed.";
        setActiveTransferFiles((prev) => ({
          ...prev,
          [file.URL]: { ...prev[file.URL], status: "error" },
        }));
        toast.error(`${file.file.name}: ${message}`);
        throw error;
      }
    };

    try {
      setLoading(true);
      if (files?.length && selectedContact) {
        let currentParent = null;
        const changeParent = (id: string | null) => {
          currentParent = id;
        };
        let index = 0;
        for (const file of files) {
          try {
            await uploadOneFile(file, currentParent, changeParent, index);
            index++;
          } catch (error) {
            // This allows the remaining files to continue uploading.
            console.error(`Failed to upload:`, error);
          }
        }
      } else {
        if (!selectedContact) return;
        dispatch(sendText({ id: crypto.randomUUID(), receiverId: selectedContact._id, content, replyToId }));
        setInput("");
        setSwitchTextArea(false);
      }
    } catch (error) {
      toast.error("Failed to send Attachment.");
      console.log("Error sending message:", error);
    } finally {
      setLoading(false);
      setInput("");
      setFiles([]);
      setReply((current) => current === reply ? null : current);
      dispatch(clearSelectedFileIndex());
    }
  };

  const previewUrls = useRef(new Set<string>());
  useEffect(() => {
    const next = new Set(files.map(({ URL }) => URL));
    for (const url of previewUrls.current) if (!next.has(url)) URL.revokeObjectURL(url);
    previewUrls.current = next;
  }, [files]);
  useEffect(() => () => {
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
  }, []);

  useEffect(() => {
    hasUserScrolledForLoad.current = false;
    lastAutoFillPage.current = null;
  }, [contactId]);

  useEffect(() => {
    const area = MessageAreaRef.current;
    const content = messageContentRef.current;
    if (!area || !content || !mainLayout.rightpart || inviteTemplate ||
      !contactId || !olderCursor || nextLoading) return;

    const fillIfNeeded = () => {
      const previous = lastAutoFillPage.current;
      if (previous?.contactId === contactId && previous.cursor === olderCursor) return;
      if (!area.clientHeight || content.offsetHeight > area.clientHeight) return;

      lastAutoFillPage.current = { contactId, cursor: olderCursor };
      void handleNextMessages();
    };

    const frame = requestAnimationFrame(fillIfNeeded);
    const observer = new ResizeObserver(fillIfNeeded);
    observer.observe(area);
    observer.observe(content);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [contactId, olderCursor, mainLayout.rightpart, inviteTemplate, nextLoading, handleNextMessages]);

  useEffect(() => {
    const target = loadMoreRef.current;
    const scrollContainer = MessageAreaRef.current;

    if (!target || !scrollContainer) return;
    const enableFetching = () => {
      hasUserScrolledForLoad.current = true;
    };

    scrollContainer.addEventListener("wheel", enableFetching, { once: true });
    scrollContainer.addEventListener("touchmove", enableFetching, {
      once: true,
    });

    const observer = new IntersectionObserver(
      (entries) => {
        const [entry] = entries;
        // Only trigger if the user has actually scrolled
        if (
          entry.isIntersecting &&
          !nextLoading &&
          hasUserScrolledForLoad.current
        ) {
          hasUserScrolledForLoad.current = false;
          handleNextMessages();
        }
      },
      {
        root: scrollContainer,
        threshold: 0.1,
      },
    );

    observer.observe(target);

    return () => {
      observer.disconnect();
      scrollContainer.removeEventListener("wheel", enableFetching);
      scrollContainer.removeEventListener("touchmove", enableFetching);
    };
  }, [nextLoading, handleNextMessages]);

  useLayoutEffect(() => {
    const area = MessageAreaRef.current;
    const content = messageContentRef.current;
    if (!area || !content || !mainLayout.rightpart || inviteTemplate) return;

    followLatest.current = true;
    const pinToLatest = () => {
      if (!followLatest.current) return;
      area.scrollTop = area.scrollHeight;
      lastScrollTop.current = area.scrollTop;
    };
    pinToLatest();
    const frame = requestAnimationFrame(pinToLatest);
    const observer = new ResizeObserver(pinToLatest);
    observer.observe(content);
    observer.observe(area);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [contactId, inviteTemplate, mainLayout.rightpart]);

  useLayoutEffect(() => {
    const area = MessageAreaRef.current;
    if (latestMessageSenderId && latestMessageSenderId === userId) followLatest.current = true;
    if (area && followLatest.current) {
      area.scrollTop = area.scrollHeight;
      lastScrollTop.current = area.scrollTop;
    }
  }, [latestMessageId, latestMessageSenderId, latestPendingId, userId]);

  useEffect(() => {
    if (input.trim().length > 0) {
      setSendDisable(false);
    } else {
      setSendDisable(true);
    }
  }, [input]);

  useEffect(() => {
    window.history.pushState({ preventExit: true }, "", window.location.href);
    const handlePopState = () => {
      dispatch(clearSelectedContact());
      router.replace("/");
    };
    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, []);

  const { handleDelete, loading: deleteLoading } = handleDeleteMessage();

  if (inviteTemplate) {
    return <InviteContact recipient={inviteRecipient} />;
  }
  if (!selectedContact) return;
  const replyPreview = activeReply ? (
    <div className="flex w-full items-center gap-2">
      <ReplyPreview target={replyTarget} userId={userId} contactName={selectedContact.name} />
      <button type="button" aria-label="Cancel reply" className="rounded-full p-2 text-txsec hover:bg-borderhl/30" onClick={() => setReply(null)}>
        <X size={16} aria-hidden />
      </button>
    </div>
  ) : null;
  const openContactInfo = (view: ContactInfoView) => {
    setContactInfoEntry((previous) => ({ view, revision: previous.revision + 1, contactId: selectedContact._id }));
    setContactInfo(true);
  };

  return (
    <RightPartPane
      visible={mainLayout.rightpart}
      className="min-h-0 overflow-hidden"
      onContextMenu={(e) => {
        e.preventDefault();
        setOptions(true);
      }}
    >
      {process.env.NODE_ENV === "development" && <CallTestPanel receiverId={selectedContact._id} />}
      {/* heading */}
      <div className="w-full box-border py-3 px-1 sm:px-4 flex shrink-0 flex-nowrap justify-between gap-1 h-16 border-b border-chat-outline bg-chat-header">
        <div
          className="flex min-w-0 grow flex-nowrap items-center gap-2 whitespace-nowrap cursor-pointer sm:gap-3"
          id="forContactInfo"
          title="Contact info"
          onClick={() => {
            openContactInfo("summary");
          }}
        >
          <div
            title="go back"
            className="flex md:hidden justify-center items-center cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              dispatch(clearSelectedContact());
              dispatch(
                updateMainLayout({
                  sidebar: false,
                  leftpart: true,
                  rightpart: false,
                }),
              );
              router.replace("/");
            }}
          >
            <ArrowLeft size={20} className="scale-x-125" />
          </div>
          <div className="size-8 shrink-0 aspect-square border rounded-full overflow-hidden">
            {selectedContact.pic ? (
              <Image
                loading="eager"
                src={selectedContact.pic}
                width={10}
                height={10}
                alt="user pic"
                className="size-full object-cover object-center"
              />
            ) : (
              <small className="size-full p-1 flex items-center justify-center uppercase font-bold">
                {validatePhoneNumber(selectedContact.name)
                  ? selectedContact.name.slice(-2)
                  : selectedContact.name.slice(0, 2)}
              </small>
            )}
          </div>
          <div className="flex min-w-0 flex-col self-center">
            <h3 className="truncate font-bold">{selectedContact.name}</h3>
            <small className="truncate text-xs text-txsec">
              {selectedContact.status ? (
                <span className="">Online</span>
              ) : (
                <span className="">
                  last seen {lastSeen(selectedContact.lastSeen)}
                </span>
              )}
            </small>
          </div>
        </div>
        <div className="flex flex-nowrap items-center gap-1 sm:gap-3">
          {!preference?.blocked && <ConversationAudioCallButton receiverId={selectedContact._id} />}
          {optionItem.map((item, i) => (
            <button
              type="button"
              disabled={item.name === "Video Call"}
              id={item.name === "Search" ? "openChatSearch" : undefined}
              onClick={() => openContactInfo("search")}
              aria-label={item.name}
              title={item.name}
              key={`rightbar/up_part/icon/${i}`}
              className="hover:bg-borderhl/30 active:bg-borderhl/30 rounded-full p-2.5 cursor-pointer transition-all hidden min-[480px]:block"
            >
              <item.icon className="size-5" />
            </button>
          ))}
          <div title="Menu" className="flex flex-col relative">
            <button
              type="button"
              id="rightellipsis"
              aria-label="Chat menu"
              aria-expanded={options}
              className="hover:bg-borderhl/30 active:bg-borderhl/30 rounded-full p-2.5 cursor-pointer transition-all"
              onClick={() => {
                setOptions((prev) => !prev);
              }}
            >
              <EllipsisVertical className="size-5" />
            </button>
            {options && (
              <RightPartMenu
                key={selectedContact._id}
                contactId={selectedContact._id}
                contactName={selectedContact.name}
                setOptions={setOptions}
                openContactInfo={openContactInfo}
              />
            )}
          </div>
        </div>
      </div>
      {/* body */}
      <article className="relative flex min-h-0 w-full flex-1 flex-col">
        <ChatWallpaper theme={chatTheme} image={wallpaper.image} />
        <article className="relative flex min-h-0 w-full flex-1 flex-col bg-contain bg-center bg-repeat">
          {/* chat area */}
          <article
            ref={MessageAreaRef}
            data-chat-scroll
            onScroll={({ currentTarget: area }) => {
              const { scrollTop, scrollHeight, clientHeight } = area;
              if (scrollHeight - clientHeight - scrollTop <= 100) {
                followLatest.current = true;
              } else if (scrollTop < lastScrollTop.current) {
                followLatest.current = false;
              }
              lastScrollTop.current = scrollTop;
            }}
            className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden [overflow-anchor:none] scrollbar-thin scrollbar-thumb-borderhl"
          >
            <div aria-hidden className="mt-auto" />
            {nextLoading ? (
              <div className="self-center mt-4">
                <LoaderCircle className="animate-spin text-[color-mix(in_srgb,var(--color-bgpri)_50%,var(--color-pri)_50%)]" />
              </div>
            ) : (
              selectedContact.next && (
                <div ref={loadMoreRef}>
                <button type="button" onClick={handleNextMessages}
                  className="py-0.5 px-2 whitespace-nowrap self-center text-xs cursor-pointer flex flex-nowrap items-center mt-4"
                >
                  <span>Load More</span>
                  <ChevronsUp
                    className="animate-bounce -mb-1 ml-1"
                    strokeWidth={1}
                    size={16}
                  />
                </button>
                </div>
              )
            )}
            <div ref={messageContentRef} className="shrink-0">
              <MessageActionsContext.Provider value={{ reply: startReply, forward: openForward, canReply: !preference?.blocked }}>
                {children}
              </MessageActionsContext.Provider>
              {pendingMessages.length > 0 && (
                <div className="flex flex-col items-end gap-1 px-4 pb-4">
                  {pendingMessages.map((item) => (
                    <div key={item.id} className="max-w-[85%] rounded-xl bg-chat-out px-3 py-2 text-sm sm:max-w-[70%]">
                      {item.replyToId && <ReplyPreview target={selectedContact.messages.find(({ _id }) => _id === item.replyToId)} userId={userId} contactName={selectedContact.name} />}
                      <p className="whitespace-pre-wrap break-words">{item.content}</p>
                      <div className="mt-1 flex items-center justify-end gap-2 text-xs" role="status">
                        {item.status === "sending" ? (
                          <span className="inline-flex items-center gap-1 text-txpri/75">
                            <LoaderCircle size={12} className="motion-safe:animate-spin" aria-hidden />
                            Sending…
                          </span>
                        ) : (
                          <>
                            <span className="text-txpri/75">Send failed</span>
                            <button type="button" className="font-semibold underline underline-offset-2" onClick={() => dispatch(sendText(item))}>
                              Retry
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </article>
          {/* input field */}
          {preference?.blocked && !selectedFor ? (
            <p className="border-t border-borderhl/40 bg-bgsec p-3 text-center text-sm text-txpri/70">Unblock this contact in Contact Info to send messages.</p>
          ) : selectedFor ? (
            <div className="w-full py-5 px-3 flex items-center justify-between flex-nowrap bg-bgsec/90">
              <div className="flex flex-nowrap items-center gap-4">
                <button
                  className="cursor-pointer rounded-full p-2 hover:bg-borderhl/50 active:bg-borderhl/50 transition-all"
                  onClick={() => {
                    dispatch(setSelectedFor(false));
                    dispatch(clearSelectionFor());
                  }}
                >
                  <X size={20} />
                </button>
                <p className="mb-1">
                  <span>{selectionFor.length}</span>
                  <span className="pl-2">selected</span>
                </p>
              </div>
              <div className="flex flex-nowrap items-center gap-4">
                {[
                  {
                    icon: selectedMessages.some((message) => !message.starred) ? Star : StarOff,
                    name: selectedMessages.some((message) => !message.starred) ? "Star selected" : "Unstar selected",
                    onClick: () => void starSelected(selectedMessages.some((message) => !message.starred)),
                    loader: starring,
                    disabled: !selectedMessages.length,
                  },
                  {
                    icon: Trash,
                    name: "Delete",
                    onClick: () => handleDelete(selectionFor),
                    loader: deleteLoading,
                  },
                  {
                    icon: Forward,
                    name: "Forward",
                    onClick: () => openForward(selectedMessages.map(({ _id }) => _id)),
                    loader: false,
                    disabled: !selectedMessages.length,
                  },
                  {
                    icon: Download,
                    name: "Download attachments",
                    onClick: downloadSelected,
                    loader: downloading,
                    disabled: !selectedMessages.some((message) => message.attachments?.length),
                  },
                ].map((item, i) => {
                  if (item.loader) {
                    return (
                      <LoaderCircle
                        key={`selected/perform/operation/${i}`}
                        size={20}
                        className="animate-spin"
                      />
                    );
                  } else {
                    return (
                      <button
                        onClick={item.onClick}
                        type="button"
                        disabled={selectionFor.length === 0 || item.disabled}
                        aria-label={item.name}
                        title={item.name}
                        className="cursor-pointer"
                        key={`selected/perform/operation/${i}`}
                      >
                        <item.icon size={20} />
                      </button>
                    );
                  }
                })}
              </div>
            </div>
          ) : (
            <div className="px-4 w-full flex flex-col justify-center mb-2 items-center">
              <div className="relative w-full">
                <Emoji
                  setMessage={setInput}
                  showPicker={showPicker}
                  setShowPicker={setShowPicker}
                />
              </div>
              <div className="relative w-full">
                <AttachItems
                  files={files}
                  setFiles={setFiles}
                  showAttachOptions={showAttachOptions}
                  setShowAttachOptions={setShowAttachOptions}
                />
              </div>
              <div className="w-full rounded-3xl bg-chat-composer">
                <div className="flex flex-col flex-nowrap border border-borderhl/60 items-center w-full rounded-3xl p-1.5">
                  {replyPreview && <div className="mb-1 w-full px-1.5 pt-1">{replyPreview}</div>}
                  {switchTextArea && (
                    <div className="p-1 h-fit overflow-hidden w-full">
                      <TextArea
                        input={input}
                        setInput={setInput}
                        setSwitchTextArea={setSwitchTextArea}
                        handleSendMessage={handleSendMessage}
                      />
                    </div>
                  )}
                  <div className="flex flex-nowrap justify-between items-center w-full">
                    <div className="flex flex-nowrap items-center">
                      <div
                        className="rounded-full p-2 hover:bg-borderhl/30 cursor-pointer flex self-end"
                        onClick={() => setShowAttachOptions((prev) => !prev)}
                      >
                        <Paperclip
                          size={20}
                          strokeWidth={2}
                          className=" -rotate-45"
                        />
                      </div>
                      <div
                        className="rounded-full p-2 hover:bg-borderhl/30 cursor-pointer flex self-end mr-2"
                        onClick={() => setShowPicker((prev) => !prev)}
                      >
                        <FaceSlightlySmiling
                          size={20}
                          strokeWidth={2}
                          className=""
                        />
                      </div>
                    </div>
                    {!switchTextArea && (
                      <TextArea
                        input={input}
                        setInput={setInput}
                        setSwitchTextArea={setSwitchTextArea}
                        handleSendMessage={handleSendMessage}
                      />
                    )}
                    <div className="flex flex-nowrap self-end">
                      {!sendDisable && input.length > 0 ? (
                        <button
                          disabled={sendDisable}
                          className="cursor-pointer rounded-full bg-pri p-2 text-on-pri"
                          onClick={handleSendMessage}
                        >
                          <IoSendSharp size={20} strokeWidth={3} />
                        </button>
                      ) : (
                        <div className="p-2 cursor-pointer mr-2">
                          <Mic strokeWidth={1.5} size={20} className="" />
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}
        </article>
      </article>
      {/* attachment */}
      {files && files.length > 0 && (
        <AttachmentSection
          files={files}
          setFiles={setFiles}
          handleSendMessage={handleSendMessage}
          loading={loading}
          activeTransferFiles={activeTransferFiles}
          replyPreview={replyPreview}
        />
      )}
      {contactInfo && contactInfoEntry.contactId === selectedContact._id && (
        <article className="absolute right-0 top-0 min-w-9/10 max-w-140 sm:min-w-100 lg:min-w-120 sm:max-w-160 h-full z-15 bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_30%)]">
          <ContactInfo
            setContactInfo={setContactInfo}
            initialView={contactInfoEntry.view}
            key={contactInfoEntry.revision}
          />
        </article>
      )}
      {forward && forward.contactId === contactId && <ForwardMessages
        messageIds={forward.ids}
        onClose={() => setForward(null)}
        onForwarded={() => {
          dispatch(setSelectedFor(false));
          dispatch(clearSelectionFor());
        }}
      />}
    </RightPartPane>
  );
}

const TextArea = ({
  input,
  setInput,
  setSwitchTextArea,
  handleSendMessage,
}: {
  input: string;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setSwitchTextArea: React.Dispatch<React.SetStateAction<boolean>>;
  handleSendMessage: () => void;
}) => {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.focus({ preventScroll: true });
      const length = textareaRef.current.value.length;
      textareaRef.current.setSelectionRange(length, length);
    }
  }, []);
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = `${textareaRef.current.scrollHeight < 24 ? 24 : textareaRef.current.scrollHeight}px`;
    }
  }, [input]);
  return (
    <textarea
      ref={textareaRef}
      value={input}
      name="text"
      id="messageInput"
      className="outline-none focus:outline-none w-full grow scrollbar-thin scrollbar-thumb-borderhl resize-none max-h-60"
      rows={1}
      onChange={(e) => {
        const textarea = e.target;
        setInput(textarea.value);
        textarea.style.height = "auto";
        const isMoreThanOneRow = textarea.scrollHeight > textarea.clientHeight;
        setSwitchTextArea(isMoreThanOneRow);
      }}
      placeholder={`Type a message`}
      onKeyDown={(e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === "Enter" && !e.shiftKey) {
          e.preventDefault();
          handleSendMessage();
        }
      }}
    />
  );
};
export const renderFileIcon = (file: File, size?: number) => {
  const s = size ? size * 4 : 28;
  if (file.type === "application/pdf") {
    return (
      <FaFilePdf
        style={{ width: `${s}px`, height: `${s}px` }}
        className={`text-red-500`}
      />
    );
  }

  // Microsoft Word / Text Docs
  if (
    file.type === "application/msword" ||
    file.type ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
    file.type.startsWith("text/")
  ) {
    return (
      <FileText
        style={{ width: `${s}px`, height: `${s}px` }}
        className="text-blue-500"
      />
    );
  }

  // Excel / Spreadsheets
  if (
    file.type === "application/vnd.ms-excel" ||
    file.type ===
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    return (
      <FileSpreadsheet
        style={{ width: `${s}px`, height: `${s}px` }}
        className="text-green-600"
      />
    );
  }

  // Video
  if (file.type.startsWith("video")) {
    return (
      <SiVlcmediaplayer
        style={{ width: `${s}px`, height: `${s}px` }}
        className="text-orange-600 "
      />
    );
  }
  // Audio
  if (file.type.startsWith("audio")) {
    return (
      <Headphones
        style={{ width: `${s}px`, height: `${s}px` }}
        className="text-pink-600"
      />
    );
  }

  // Default Fallback Icon
  return (
    <GenericFile
      style={{ width: `${s}px`, height: `${s}px` }}
      className="text-gray-400"
    />
  );
};
