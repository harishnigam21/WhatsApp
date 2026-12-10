import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How the chat service handles account, messaging, and Google Contacts data.",
};

export default function PrivacyPage() {
  const supportEmail = process.env.NEXT_PUBLIC_SUPPORT_EMAIL;

  return (
    <>
      <h1>Privacy Policy</h1>
      <p>This policy explains how the chat service at Nigam Studio handles information when you create an account, use chats and calls, or import contacts.</p>

      <section>
        <h2>Account, chats and calls</h2>
        <p>We use your phone number to verify your account and let people find you by number. We store your name, email address and any profile information you provide. We use session cookies and browser storage to keep you signed in, remember settings and support chat features.</p>
        <p>We process messages, attachments, delivery and read status, and call history to provide chats and calls. Other participants can receive the messages and files you send. When you submit a report, we process your report and any associated details to investigate it.</p>
      </section>

      <section>
        <h2>Google Contacts import</h2>
        <p>When you choose <strong>Import from Google Contacts</strong>, Google asks for read-only permission to access your contacts. After you approve, your browser requests contact names and phone numbers from the Google People API. We use these fields to import valid numbers into your saved contacts and check which numbers are registered so you can start a chat or send an invitation.</p>
        <p>The imported names and numbers are sent to our service and stored in your account’s contact list. Google OAuth access tokens are used in the browser for the import. We do not send them to our servers or store them for later use. The integration does not modify your Google contacts, read Gmail or Drive, or sync changes in the background.</p>
        <p>We use Google Contacts data to provide the contact import and address book features you request. We do not sell it, use it for advertising, or share your imported address book with other users. Our use of information received from Google APIs adheres to the Google API Services User Data Policy, including its Limited Use requirements. <a className="font-medium text-pri underline" href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a></p>
      </section>

      <section>
        <h2>Service providers</h2>
        <p>We use Google Firebase for phone verification, Cloudinary to store and deliver uploaded media, and hosting and database services to run the app and store account and chat data. These services process the information needed for their roles.</p>
      </section>

      <section>
        <h2>Retention and your choices</h2>
        <p>Saved contacts remain in your app account after import. You can revoke future Google Contacts access in your Google Account settings. Revoking access does not remove copies already imported into the app. <a className="font-medium text-pri underline" href="https://myaccount.google.com/connections">Manage Google Account connections</a></p>
        <p>Clearing or deleting a chat for yourself removes it from your view as described in the app. Other participants can retain their own copies. Disappearing messages follow the timer set for new messages in that chat.</p>
        {supportEmail && <p>To ask about your data or request deletion of your account or imported contacts, email <a className="font-medium text-pri underline" href={`mailto:${supportEmail}`}>{supportEmail}</a>.</p>}
      </section>
    </>
  );
}
