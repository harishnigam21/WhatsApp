import { notFound } from "next/navigation";
import Link from "next/link";
import ModerationReview, { type ReportPage } from "@/components/moderation/ModerationReview";
import { serverFetch } from "@/utils/serverApi";

export default async function ModerationPage() {
  const response = await serverFetch<ReportPage>("api/moderation/contact-reports", "GET");
  if (response.status === 403) notFound();
  if (!response.success || !response.data) {
    return <main className="mx-auto w-full max-w-3xl space-y-3 p-6">
      <h1 className="text-xl font-semibold">Moderation is temporarily unavailable</h1>
      <Link href="/" className="text-pri underline">Back to chats</Link>
    </main>;
  }
  return <ModerationReview initial={response.data} />;
}
