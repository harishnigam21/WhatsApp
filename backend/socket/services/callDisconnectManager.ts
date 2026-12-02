export type CallParticipant = "caller" | "receiver";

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
  onTimeout: () => void,
): void => {
  clearParticipantDisconnectTimeout(callId, participant);

  let participantTimeouts = disconnectTimeouts.get(callId);

  if (!participantTimeouts) {
    participantTimeouts = new Map();

    disconnectTimeouts.set(callId, participantTimeouts);
  }

  const timeout = setTimeout(() => {
    clearParticipantDisconnectTimeout(callId, participant);

    onTimeout();
  }, DISCONNECT_GRACE_PERIOD);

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
