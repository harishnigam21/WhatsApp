import { createContext, type RefObject } from "react";

export const documentPickerAccept = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,application/*";
export type DocumentDraft = { owner: string; recipient: string; files: File[] };
export const DocumentDraftContext = createContext<RefObject<DocumentDraft | null> | null>(null);
