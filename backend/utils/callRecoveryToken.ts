import {
  randomBytes,
  createHash,
  timingSafeEqual,
} from "node:crypto";

export const hashRecoveryToken = (
  token: string,
): string => {
  return createHash("sha256")
    .update(token)
    .digest("hex");
};

export const generateRecoveryToken = () => {
  const token = randomBytes(32).toString("hex");

  return {
    token,
    tokenHash: hashRecoveryToken(token),
  };
};

export const verifyRecoveryToken = (
  token: string,
  tokenHash: string,
): boolean => {
  if (
    typeof token !== "string" ||
    !/^[a-f0-9]{64}$/i.test(token) ||
    !/^[a-f0-9]{64}$/i.test(tokenHash)
  ) {
    return false;
  }

  const receivedHash = hashRecoveryToken(token);

  return timingSafeEqual(
    Buffer.from(receivedHash, "hex"),
    Buffer.from(tokenHash, "hex"),
  );
};