"use client";

import { useEffect, useRef, useState } from "react";
import Welcome from "./Welcome";
import NumberVerify from "./NumberVerify";
import useApi from "@/hooks/useApi";
import toast from "react-hot-toast";
import MoreDetails from "./MoreDetails";
import OTPVerify, { OTPState } from "./OTPVerify";
import {
  ConfirmationResult,
  RecaptchaVerifier,
  signInWithPhoneNumber,
} from "firebase/auth";
import { auth, firebaseErrorMessages } from "@/utils/firebase";
import { validatePhoneNumber } from "@/utils/validatePhoneNumber";
import { setLoginStatus, setUser, User } from "@/redux/slices/UserSlice";
import { useAppDispatch } from "@/redux/Store";
import { useRouter } from "next/navigation";
import { FirebaseError } from "firebase/app";

const resendCooldown = 30_000;
const resendWindow = 15 * 60_000;
const maxCodes = 4;
const pendingInvitationKey = "chat.signup.invitation";

function readSignupInvitation(invitation?: string) {
  const urlInvitation = new URLSearchParams(window.location.search).get("invite");
  const fromLink = invitation || (urlInvitation && urlInvitation.length <= 1024 ? urlInvitation : undefined);
  try {
    if (fromLink) sessionStorage.setItem(pendingInvitationKey, fromLink);
    return fromLink ?? sessionStorage.getItem(pendingInvitationKey);
  } catch {
    return fromLink;
  }
}

function clearSignupInvitation() {
  try {
    sessionStorage.removeItem(pendingInvitationKey);
  } catch {
    // The browser can disable access to session storage.
  }
}

function clearCaptcha(
  challenge: { verifier: RecaptchaVerifier; element: HTMLElement } | null,
) {
  if (!challenge) return;
  try {
    challenge.verifier.clear();
  } finally {
    challenge.element.remove();
  }
}

export default function Main({
  locked = false,
  invitation,
}: {
  locked?: boolean;
  invitation?: string;
}) {
  const [sendOTPLoading, setSendOTPLoading] = useState<boolean>(false);
  const otpSending = useRef(false);
  const sentAt = useRef<number[]>([]);
  const captchaHost = useRef<HTMLDivElement>(null);
  const challengeRef = useRef<{
    verifier: RecaptchaVerifier;
    element: HTMLElement;
  } | null>(null);
  const [loginLoading, setLoginLoading] = useState<boolean>(false);
  const { sendRequest: saveInfoRequest, loading: saveInfoLoading } = useApi();
  const { sendRequest: loginRequest } = useApi();
  const [agree, setAgree] = useState(locked);
  const [countryCode, setCountryCode] = useState<string | null>(null);
  const [mobileNumber, setMobileNumber] = useState<string | null>(null);
  const [moreDetails, setMoreDetails] = useState<boolean>(false);
  const [VerifyOTP, setVerifyOTP] = useState<boolean>(false);
  const [Name, setName] = useState<string>("");
  const [Email, setEmail] = useState<string>("");
  const [Pic, setPic] = useState<File | null>(null);
  const [Banner, setBanner] = useState<File | null>(null);
  const [Bio, setBio] = useState<string>("");
  const [timer, setTimer] = useState(0);
  const [resendAfter, setResendAfter] = useState(0);
  const [otp, setOTP] = useState<OTPState>(Array(6).fill("") as OTPState);
  const [stoken, setsToken] = useState<string | null>(null);
  const [confirmationResult, setConfirmationResult] =
    useState<ConfirmationResult | null>(null);
  const router = useRouter();
  const dispatch = useAppDispatch();
  const pendingInvitation = useRef(invitation);
  useEffect(() => {
    pendingInvitation.current = readSignupInvitation(invitation) ?? pendingInvitation.current;
  }, [invitation]);
  useEffect(() => {
    if (!resendAfter) return;
    const updateTimer = () => {
      const remaining = Math.max(
        0,
        Math.ceil((resendAfter - Date.now()) / 1000),
      );
      setTimer(remaining);
      if (!remaining) setResendAfter(0);
    };
    updateTimer();
    const interval = window.setInterval(updateTimer, 1000);
    return () => window.clearInterval(interval);
  }, [resendAfter]);
  useEffect(
    () => () => {
      const challenge = challengeRef.current;
      challengeRef.current = null;
      clearCaptcha(challenge);
    },
    [],
  );
  const handleWrongNumber = () => {
    setMobileNumber(null);
    setCountryCode(null);
    setVerifyOTP(false);
    setMoreDetails(false);
  };
  const handleSendOTP = async () => {
    if (otpSending.current) return;
    if (Date.now() < resendAfter) {
      toast.error("Please wait before requesting another code.");
      return;
    }
    otpSending.current = true;
    setSendOTPLoading(true);
    let captchaElement: HTMLDivElement | undefined;
    try {
      if (!countryCode) {
        toast.error("No country code selected");
        return;
      }
      if (!mobileNumber) {
        toast.error("Mobile number is required");
        return;
      }
      if (!validatePhoneNumber(`${countryCode + mobileNumber}`)) {
        toast.error("Invalid phone number");
        return;
      }
      if (!captchaHost.current) throw new Error("Missing CAPTCHA container");
      // Firebase clears its verifier but leaves invisible widget markup in the host element.
      captchaElement = document.createElement("div");
      captchaHost.current.appendChild(captchaElement);
      const appVerifier = new RecaptchaVerifier(
        captchaElement,
        { size: "invisible" },
        auth,
      );
      challengeRef.current = { verifier: appVerifier, element: captchaElement };
      const result = await signInWithPhoneNumber(
        auth,
        `${countryCode}${mobileNumber}`,
        appVerifier,
      );
      setConfirmationResult(result);
      const now = Date.now();
      const recent = sentAt.current.filter((time) => now - time < resendWindow);
      recent.push(now);
      sentAt.current = recent;
      const nextAllowedAt = Math.max(
        now + resendCooldown,
        recent.length >= maxCodes ? recent[0] + resendWindow : 0,
      );
      setTimer(Math.ceil((nextAllowedAt - now) / 1000));
      setResendAfter(nextAllowedAt);
      setVerifyOTP(true);
      toast.success("OTP sent successfully!");
    } catch (error) {
      const code = error instanceof FirebaseError ? error.code : undefined;
      if (process.env.NODE_ENV === "development") {
        console.info(
          "Phone verification failed",
          code ?? (error instanceof Error ? error.name : "Unknown error"),
        );
      }
      toast.error(
        code
          ? (firebaseErrorMessages[code] ??
              "Couldn't send a verification code. Try again.")
          : "Couldn't start the verification challenge. Try again.",
      );
    } finally {
      const challenge = challengeRef.current;
      challengeRef.current = null;
      otpSending.current = false;
      setSendOTPLoading(false);
      if (challenge) clearCaptcha(challenge);
      else captchaElement?.remove();
    }
  };

  const handleInfoSubmit = async () => {
    const formData = new FormData();
    if (saveInfoLoading) return;
    if (!stoken) {
      setMoreDetails(false);
      setVerifyOTP(false);
      return;
    }
    if (Pic && !(Pic instanceof File)) {
      toast.error("Invalid Pic");
      return;
    }
    if (Banner && !(Banner instanceof File)) {
      toast.error("Invalid Banner");
      return;
    }
    if (!Name.trim() || !Email.trim()) {
      toast.error("Both Name and Email requires");
      return;
    }
    if (Bio && Bio.length > 120) {
      toast.error("Keep Bio within 120 letters");
      return;
    }
    const emailRegex = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;
    if (!emailRegex.test(Email)) {
      toast.error("Invalid Email ID");
      return;
    }
    formData.append("token", stoken);
    const signupInvitation = readSignupInvitation(invitation) ?? pendingInvitation.current;
    if (signupInvitation) formData.set("invitation", signupInvitation);
    formData.append("name", Name);
    formData.append("email", Email);
    mobileNumber && formData.append("phone", mobileNumber);
    countryCode && formData.append("phoneCode", countryCode);
    Pic && formData.append("pic", Pic);
    Banner && formData.append("banner", Banner);
    formData.append("bio", Bio);
    await saveInfoRequest("api/users/new", "POST", formData)
      .then(async (result) => {
        if (result && result.success) {
          const responseData = result.data as {
            tk: string;
            invitedChatId?: string;
          };
          const tk = responseData.tk || null;
          await handleVerifyOTP(true, tk, responseData.invitedChatId);
        } else {
          const responseData = result.data as {
            message: string;
          };
          if (result.status == 403) {
            toast.error(responseData.message);
          } else {
            throw new Error(
              responseData?.message ||
                "Sorry we are unable to move forward now, please try again later",
            );
          }
        }
      })
      .catch((error) => {
        console.log(error);
        if (error instanceof Error) {
          toast.error(error.message);
        } else {
          toast.error(
            "Sorry we are unable to move forward now, please try again later",
          );
        }
        setAgree(false);
      });
  };

  const handleVerifyOTP = async (
    skip: boolean = false,
    tk: string | null = null,
    invitedChatId?: string,
  ) => {
    if (loginLoading) return;
    setLoginLoading(true);
    try {
      if (!confirmationResult) {
        setVerifyOTP(false);
        toast.error("Looks like you have not requested for OTP yet !");
        return;
      }
      let idToken = tk;
      if (!skip) {
        const result = await confirmationResult.confirm(otp.join(""));
        const user = result.user;
        // Get Firebase ID Token
        idToken = await user.getIdToken();
        setsToken(idToken);
      }
      // Send ID Token to your Node.js backend
      await loginRequest("api/auth/login", "POST", { token: idToken }).then(
        (result) => {
          const responseData = result.data as {
            message: string;
            user: User;
            actk: string;
            moreDetails?: boolean;
          };
          if (result && result.success) {
            clearSignupInvitation();
            pendingInvitation.current = undefined;
            toast.success(responseData?.message || "OTP verified successfully");
            dispatch(setLoginStatus("authenticated"));
            dispatch(setUser(responseData.user));
            if (responseData.user._id) {
              dispatch({
                type: "socket/connect",
                payload: responseData.user._id,
              });
            }
            router.replace(invitedChatId ? `/c=${invitedChatId}` : "/");
          } else {
            if (responseData?.moreDetails === true) {
              setMoreDetails(true);
              return;
            }
            throw new Error(responseData?.message || "Failed to Login");
          }
        },
      );
    } catch (error) {
      toast.error(
        error instanceof FirebaseError
          ? (firebaseErrorMessages[error.code] ??
              "Couldn't verify the code. Try again.")
          : error instanceof Error
            ? error.message
            : "Couldn't sign in. Try again.",
      );
    } finally {
      setLoginLoading(false);
    }
  };

  return (
    <>
      {locked && !VerifyOTP && (
        <p
          className="px-4 pt-6 text-center font-medium text-txpri"
          role="status"
        >
          Sign in again to unlock your chats.
        </p>
      )}
      {!agree ? (
        <Welcome setAgree={setAgree} />
      ) : agree && moreDetails ? (
        <MoreDetails
          Name={Name}
          setName={setName}
          Email={Email}
          setEmail={setEmail}
          Pic={Pic}
          setPic={setPic}
          Banner={Banner}
          setBanner={setBanner}
          Bio={Bio}
          setBio={setBio}
          handleInfoSubmit={handleInfoSubmit}
          saveInfoLoading={saveInfoLoading}
          loginLoading={loginLoading}
        />
      ) : agree && countryCode && mobileNumber && VerifyOTP ? (
        <OTPVerify
          otp={otp}
          setOTP={setOTP}
          countryCode={countryCode}
          loading={loginLoading}
          mobileNumber={mobileNumber}
          setAgree={setAgree}
          handleWrongNumber={handleWrongNumber}
          timer={timer}
          resendStatus={!resendAfter}
          handlSendOTP={handleSendOTP}
          sendOTPLoading={sendOTPLoading}
          handleVerifyOTP={handleVerifyOTP}
        />
      ) : (
        <NumberVerify
          mobileNumber={mobileNumber}
          setMobileNumber={setMobileNumber}
          setCountryCode={setCountryCode}
          handlSendOTP={handleSendOTP}
          sendOTPLoading={sendOTPLoading}
        />
      )}
      <div ref={captchaHost} />
    </>
  );
}
