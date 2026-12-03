import Contacts from "../../models/Contacts";
import User from "../../models/User";

export async function messageSenderProfile(sender: string, receiver: string) {
  const profile = await User.findById(sender).select("pic fullPhone lastSeen").lean().catch(() => null);
  if (!profile) return undefined;
  const contact = profile.fullPhone
    ? await Contacts.findOne({ userId: receiver, fullPhone: profile.fullPhone }).select("name").lean().catch(() => null)
    : null;
  return {
    _id: sender, name: contact?.name || profile.fullPhone || "Contact",
    pic: contact ? profile.pic : null, fullPhone: profile.fullPhone, lastSeen: profile.lastSeen,
  };
}
