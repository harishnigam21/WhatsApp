import { parsePhoneNumberFromString } from "libphonenumber-js";
import { createVCF } from "./createVCF";

export const googleContactsScope = "https://www.googleapis.com/auth/contacts.readonly";

type GoogleContactsPage = {
  connections?: {
    names?: { displayName?: string; metadata?: { primary?: boolean } }[];
    phoneNumbers?: { canonicalForm?: string; value?: string }[];
  }[];
  nextPageToken?: string;
};

export async function readGoogleContacts(accessToken: string, countryCode: string, signal: AbortSignal) {
  const contacts = new Map<string, { name: string; tel: string; email: string }>();
  const url = new URL("https://people.googleapis.com/v1/people/me/connections");
  url.searchParams.set("personFields", "names,phoneNumbers");
  url.searchParams.set("sources", "READ_SOURCE_TYPE_CONTACT");
  url.searchParams.set("pageSize", "1000");
  do {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
      signal,
    });
    if (!response.ok) throw new Error("Couldn’t read Google Contacts. Check your Google permissions and try again.");
    const page: GoogleContactsPage = await response.json();
    for (const contact of page.connections ?? []) {
      const names = contact.names ?? [];
      const name = (names.find((entry) => entry.metadata?.primary)?.displayName ?? names[0]?.displayName ?? "")
        .replace(/[\r\n]+/g, " ").trim();
      for (const phone of contact.phoneNumbers ?? []) {
        const parsed = parsePhoneNumberFromString(phone.canonicalForm || phone.value || "", {
          defaultCallingCode: countryCode.replace(/^\+/, ""),
          extract: false,
        });
        if (!parsed?.isValid()) continue;
        const tel = parsed.number;
        const existing = contacts.get(tel);
        if (!existing || (existing.name === tel && name)) {
          contacts.set(tel, { name: name || tel, tel, email: "" });
        }
      }
    }
    if (!page.nextPageToken) break;
    url.searchParams.set("pageToken", page.nextPageToken);
  } while (true);

  if (!contacts.size) throw new Error("There are no Google contacts with valid phone numbers to import.");
  const vcf = createVCF([...contacts.values()]);
  if (vcf.size > 5 * 1024 * 1024) throw new Error("These contacts exceed the 5 MB import limit.");
  return new File([vcf], "google-contacts.vcf", { type: "text/vcard" });
}
