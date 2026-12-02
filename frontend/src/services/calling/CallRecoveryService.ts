interface CallRecoveryCredentials {
  callId: string;
  token: string;
}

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
