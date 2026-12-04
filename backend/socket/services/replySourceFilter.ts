import { visibleAt } from "./messageExpiry";

export function replySourceFilter(replyToId: string, viewerId: string, contactId: string) {
  return {
    _id: replyToId,
    deletedForEveryone: { $ne: true },
    deletedFor: { $ne: viewerId },
    inTrash: { $ne: viewerId },
    $and: [visibleAt()],
    $or: [
      { sender_id: viewerId, receiver_id: contactId },
      { sender_id: contactId, receiver_id: viewerId },
    ],
  };
}
