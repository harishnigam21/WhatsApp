import type { CallParticipant } from "../../types/call.types";

const DISCONNECT_GRACE_PERIOD = 20_000;

const disconnectTimeouts = new Map<
  string,
  Map<CallParticipant, ReturnType<typeof setTimeout>>
>();

export const clearParticipantDisconnectTimeout = (
  callId: string,
  participant: CallParticipant,
): void => {
  const participantTimeouts = disconnectTimeouts.get(callId);

  if (!participantTimeouts) return;

  const timeout = participantTimeouts.get(participant);

  if (timeout !== undefined) {
    clearTimeout(timeout);
    participantTimeouts.delete(participant);
  }

  if (participantTimeouts.size === 0) {
    disconnectTimeouts.delete(callId);
  }
};

export const startParticipantDisconnectTimeout = (
  callId: string,
  participant: CallParticipant,
  deadline: number,
  onTimeout: () => void,
): void => {
  clearParticipantDisconnectTimeout(callId, participant);

  let participantTimeouts = disconnectTimeouts.get(callId);

  if (!participantTimeouts) {
    participantTimeouts = new Map();

    disconnectTimeouts.set(callId, participantTimeouts);
  }

  const timeout = setTimeout(() => {
    if (disconnectTimeouts.get(callId)?.get(participant) !== timeout) return;

    clearParticipantDisconnectTimeout(callId, participant);

    onTimeout();
  }, Math.max(0, Math.ceil(deadline - performance.now())));

  participantTimeouts.set(participant, timeout);
};

export const clearCallDisconnectTimeouts = (callId: string): void => {
  const participantTimeouts = disconnectTimeouts.get(callId);

  if (!participantTimeouts) return;

  participantTimeouts.forEach((timeout) => {
    clearTimeout(timeout);
  });

  disconnectTimeouts.delete(callId);
};

export const getDisconnectGracePeriod = (): number => {
  return DISCONNECT_GRACE_PERIOD;
};
