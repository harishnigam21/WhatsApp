import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "Terms for using the Nigam Studio chat service.",
};

export default function TermsPage() {
  const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL;

  return (
    <>
      <h1>Terms of Service</h1>
      <p>These terms govern your use of the chat service at Nigam Studio. By choosing <strong>Agree and Continue</strong>, you agree to these terms. Our <Link href="/privacy" className="font-medium text-pri underline">Privacy Policy</Link> explains how we handle personal information.</p>

      <section>
        <h2>Your account</h2>
        <p>Use a phone number you are authorized to verify and keep your account details accurate. Keep verification codes private and sign out from devices you share. You must meet the age and consent requirements that apply to your use of the service.</p>
      </section>

      <section>
        <h2>Acceptable use</h2>
        <p>Do not use the service to harass, threaten, impersonate or defraud others, distribute malware, send spam or unsolicited bulk invitations, or access another person’s account without permission. Respect others’ privacy and share or import contact information only when you have the right to do so.</p>
      </section>

      <section>
        <h2>Messages, files and contacts</h2>
        <p>You keep any rights you have in the content you share. You allow us to process, store and deliver it as needed to provide the features you use. Recipients may keep or share copies of what you send. Google Contacts import is optional and requires your authorization through Google.</p>
      </section>

      <section>
        <h2>Availability and enforcement</h2>
        <p>Features may change or be unavailable during maintenance or outages. Do not rely on the service to reach emergency responders. We may restrict or suspend access for abuse or to protect users and the service. These terms preserve rights that cannot be waived under applicable law.</p>
      </section>

      <section>
        <h2>Changes to these terms</h2>
        <p>We will post updated terms on this page when they change.</p>
        {supportEmail && <p>For questions about these terms, email <a className="font-medium text-pri underline" href={`mailto:${supportEmail}`}>{supportEmail}</a>.</p>}
      </section>
    </>
  );
}
