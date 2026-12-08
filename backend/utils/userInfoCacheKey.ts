import { envList } from "../envConfig";

export const userInfoCacheKey = (userId: string) =>
  `${envList.ROOT || "WhatsApp"}UserInfo-${userId}`;
