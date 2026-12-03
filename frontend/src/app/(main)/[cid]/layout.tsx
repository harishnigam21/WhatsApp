import Shell from "@/components/chat/Shell";
import RightPart from "@/components/main/RightPart";
import type { InviteRecipient } from "@/components/contact/InviteContact";
import type { selectedContactType } from "@/redux/slices/ChatSlice";
import { serverFetch } from "@/utils/serverApi";
import type { Metadata } from "next";
import { cache, type ReactNode } from "react";

type InviteResponse = { invite: true; inviteContact: InviteRecipient | null };
const loadChat = cache((id: string) => serverFetch<selectedContactType | InviteResponse>(`api/chat/${id}`, "GET"));

function chatIdFromRoute(cid: string) {
  const decoded = decodeURIComponent(cid);
  return decoded.startsWith("c=") ? decoded.slice(2) : decoded;
}

export async function generateMetadata({ params }: { params: Promise<{ cid: string }> }): Promise<Metadata> {
  const { cid } = await params;
  const { data, success } = await loadChat(chatIdFromRoute(cid));
  const projectName = process.env.NEXT_PUBLIC_PROJECT_NAME;
  return {
    title: success && data && "phone" in data && data.phone ? `${projectName} | ${data.phoneCode}${data.phone}` : projectName,
    description: `User chatting via ${projectName}`,
  };
}

export default async function ChatLayout({ children, params }: {
  children: ReactNode;
  params: Promise<{ cid: string }>;
}) {
  const { cid } = await params;
  const response = await loadChat(chatIdFromRoute(cid));
  const { data } = response;
  return (
    <>
      <Shell dataChat={response.success && data && "messages" in data ? data : null} invite={response.status === 404} />
      <RightPart inviteRecipient={data && "inviteContact" in data ? data.inviteContact : null}>{children}</RightPart>
    </>
  );
}
