interface CallRecoveryCredentials {
  callId: string;
  token: string;
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");

export const createAcceptanceCredential = async () => {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return { token, recoveryTokenHash: hex(new Uint8Array(digest)) };
};

class CallRecoveryService {
  private credentials: CallRecoveryCredentials | null = null;

  setCredentials(callId: string, token: string): void {
    this.credentials = {
      callId,
      token,
    };
  }

  getCredentials(): CallRecoveryCredentials | null {
    return this.credentials ? { ...this.credentials } : null;
  }

  hasCredentials(callId: string): boolean {
    return this.credentials?.callId === callId;
  }

  clearCredentials(callId?: string): void {
    if (callId && this.credentials?.callId !== callId) {
      return;
    }

    this.credentials = null;
  }
}

export const callRecoveryService = new CallRecoveryService();
