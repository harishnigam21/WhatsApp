import { ChevronDown, EllipsisVertical, Globe } from "lucide-react";
import AnimatedLogo from "./AnimatedLogo";
import { useRef, useState } from "react";
import { useUnFocus } from "@/hooks/useUnFocus";
import Link from "next/link";

export default function Welcome({
  setAgree,
}: {
  setAgree: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const [menu, setMenu] = useState<boolean>(false);
  const menuRef = useRef<HTMLOListElement>(null);
  useUnFocus("", setMenu, menuRef);

  return (
    <section className="relative text-txpri w-full grow grid grid-cols-1 md:grid-cols-2 p-2 md:p-4 lg:p-8">
      <div className="w-full flex items-center-safe justify-center-safe overflow-hidden">
        <AnimatedLogo />
      </div>
      <div className="w-full flex flex-col items-center-safe justify-center-safe -mt-30 md:mt-0">
        <h1 className="text-3xl sm:text-4xl mb-3 text-center">
          Welcome to {process.env.NEXT_PUBLIC_PROJECT_NAME || "WhatsApp"}
        </h1>
        <p className="mb-6 text-center text-txsec">Send messages and files, make calls, and import contacts to find people you know.</p>
        <p className="text-sm sm:text-lg text-center">
          Read our{" "}
          <Link href="/privacy" className="font-medium text-pri underline">Privacy Policy</Link>. Tap
          "Agree and continue" to accept our{" "}
          <Link href="/terms" className="font-medium text-pri underline">Terms of Service</Link>.
          We’ll send an SMS to verify your phone number.
        </p>
        <button className="flex gap-2 items-center rounded-full py-3 px-4 cursor-pointer mt-8 bg-borderhl">
          <Globe size={25} />
          <p className="text-lg -mt-1">English</p>
          <ChevronDown size={14} className="" />
        </button>
        <button
          className="flex rounded-full bg-pri text-on-pri mt-8 py-3 px-8 text-lg cursor-pointer"
          onClick={() => setAgree(true)}
        >
          Agree and Continue
        </button>
      </div>
      <div className="fixed top-4 right-4">
        <button
          className="flex items-center cursor-pointer p-2 rounded-full hover:bg-bgsec/80 active:bg-bgsec/80 transition-all"
          onClick={() => setMenu((prev) => !prev)}
        >
          <EllipsisVertical strokeWidth={3} size={30} />
        </button>
        {menu && (
          <ol
            ref={menuRef}
            className="fixed top-15 right-4 bg-bgsec rounded-2xl border border-borderhl list-none w-30 overflow-hidden"
          >
            <li className="px-3 py-1.5 cursor-pointer hover:bg-borderhl active:bg-borderhl transition-all">
              Help
            </li>
          </ol>
        )}
      </div>
    </section>
  );
}
