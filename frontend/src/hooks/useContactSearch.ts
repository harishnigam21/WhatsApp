import { useEffect, useMemo, useState } from "react";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";

export function phoneFromSearch(search: string, countryCode = "") {
  const text = search.trim();
  if (!/^\+?[\d\s().-]+$/.test(text)) return "";

  const explicitCode = text.startsWith("+");
  const defaultCallingCode = countryCode.replace(/^\+/, "");
  if (!explicitCode && !defaultCallingCode) return "";

  const phone = parsePhoneNumberFromString(text, { defaultCallingCode, extract: false });
  if (!phone?.isValid() || (!explicitCode && phone.countryCallingCode !== defaultCallingCode)) {
    return "";
  }

  const type = phone.getType();
  return type === "MOBILE" || type === "FIXED_LINE_OR_MOBILE" ? phone.number : "";
}

export function useContactSearch<T extends { name: string; fullPhone: string }>(
  contacts: T[],
  delay = 400,
) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Debouncing
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, delay);

    return () => clearTimeout(timer);
  }, [search, delay]);

  // Client-side filtering
  const filteredContacts = useMemo(() => {
    if (!debouncedSearch) return contacts;

    const query = debouncedSearch.toLowerCase();
    const phoneQuery = /^\+?[\d\s().-]+$/.test(query)
      ? query.replace(/[\s().-]/g, "")
      : "";

    return contacts.filter((contact) => {
      return (
        contact.name?.toLowerCase().includes(query) ||
        contact.fullPhone?.includes(query) ||
        Boolean(phoneQuery && contact.fullPhone?.includes(phoneQuery))
      );
    });
  }, [contacts, debouncedSearch]);

  return {
    search,
    setSearch,
    filteredContacts,
  };
}
