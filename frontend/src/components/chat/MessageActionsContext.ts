import { createContext } from "react";

export const MessageActionsContext = createContext<{
  reply: (id: string) => void;
  forward: (ids: string[]) => void;
  canReply: boolean;
} | null>(null);
