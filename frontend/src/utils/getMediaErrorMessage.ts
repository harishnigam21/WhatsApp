export const getMediaErrorMessage = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return "Unable to access microphone";
  }

  switch (error.name) {
    case "NotAllowedError":
      return "Microphone permission denied";

    case "NotFoundError":
      return "No microphone device found";

    case "NotReadableError":
      return "Microphone is unavailable or could not be accessed";

    case "OverconstrainedError":
      return "Microphone configuration is not supported";

    case "AbortError":
      return "Microphone access was interrupted";

    case "SecurityError":
      return "Microphone access is blocked";

    default:
      return error.message;
  }
};
