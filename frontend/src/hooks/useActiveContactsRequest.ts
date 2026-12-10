import { useCallback } from "react";
import useApi, { type ApiResponse } from "@/hooks/useApi";
import { useAppSelector } from "@/redux/Store";
import type { ActiveContact } from "@/redux/slices/ChatSlice";

type ActiveContactsRequest = {
  owner: string;
  version: number;
  response: Promise<ApiResponse<ActiveContact[]>>;
};

let latest: ActiveContactsRequest | undefined;

export function useActiveContactsRequest() {
  const { sendRequest } = useApi<ActiveContact[]>();
  const owner = useAppSelector((state) => state.user.userInfo?._id);
  const version = useAppSelector((state) => state.chat.sync.version);

  return useCallback(() => {
    if (!owner) return sendRequest("api/users/active-contacts");
    if (latest?.owner === owner && latest.version === version) return latest.response;

    const request: ActiveContactsRequest = {
      owner,
      version,
      response: sendRequest("api/users/active-contacts").then((result) => {
        if (latest === request && (!result.success || !Array.isArray(result.data))) latest = undefined;
        return result;
      }),
    };
    latest = request;
    return request.response;
  }, [owner, sendRequest, version]);
}
