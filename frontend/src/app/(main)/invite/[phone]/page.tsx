import Shell from "@/components/chat/Shell";
import InviteContact from "@/components/contact/InviteContact";
import { notFound } from "next/navigation";

export default async function InvitePage({ params }: {
  params: Promise<{ phone: string }>;
}) {
  const { phone: segment } = await params;
  // Accept new digit-only URLs and existing URLs with a literal or encoded plus.
  const digits = segment.replace(/^(?:\+|%2b)/i, "");
  if (!/^[1-9]\d{6,14}$/.test(digits)) notFound();
  const phone = `+${digits}`;

  return (
    <>
      <Shell dataChat={null} invite />
      <InviteContact key={phone} recipient={{ fullPhone: phone }} />
    </>
  );
}
