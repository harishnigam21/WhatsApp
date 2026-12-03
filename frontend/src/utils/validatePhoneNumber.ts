import { parsePhoneNumberFromString } from "libphonenumber-js";

export function validatePhoneNumber(phone: string): boolean {
  return parsePhoneNumberFromString(phone)?.isValid() ?? false;
}
