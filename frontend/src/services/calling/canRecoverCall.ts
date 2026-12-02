import type { CallState } from "@/redux/slices/CallSlice";
import { callRecoveryService } from "./CallRecoveryService";

export const canRecoverCall = (call: CallState): boolean => {
  if (!call.callId) return false;

  if (call.status !== "connecting" && call.status !== "connected") {
    return false;
  }

  return callRecoveryService.hasCredentials(call.callId);
};
