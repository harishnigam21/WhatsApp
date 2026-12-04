import {
  Copy,
  Flag,
  Forward,
  Pin,
  PinOff,
  Reply,
  SmilePlus,
  SquareCheck,
  Star,
  StarOff,
  Trash,
} from "lucide-react";
import {
  autoUpdate,
  flip,
  FloatingPortal,
  offset,
  shift,
  useFloating,
} from "@floating-ui/react";
import { RefObject, useEffect } from "react";

export default function MessageListMenu({
  setOptions,
  options,
  sectionRef,
  messageRef,
  downRef,
  handleStar,
  handleDelete,
  handleReply,
  handleCopy,
  handleForward,
  handleSelect,
  handleReact,
  handlePin,
  handleReport,
  pinned,
  starred,
  deleted,
}: {
  options: boolean;
  setOptions: React.Dispatch<React.SetStateAction<boolean>>;
  sectionRef: RefObject<HTMLDivElement | null>;
  messageRef: RefObject<HTMLDivElement | null>;
  downRef: RefObject<HTMLButtonElement | null>;
  handleStar: () => void;
  handleDelete: () => void | Promise<void>;
  handleReply?: () => void;
  handleCopy?: () => void | Promise<void>;
  handleForward?: () => void;
  handleSelect: () => void;
  handleReact?: () => void;
  handlePin?: () => void | Promise<void>;
  handleReport?: () => void;
  pinned?: boolean;
  starred: boolean;
  deleted: boolean;
}) {
  const section = sectionRef.current;
  const { refs, floatingStyles } = useFloating({
    open: options,
    onOpenChange: setOptions,
    placement: "bottom-start",
    strategy: "fixed",
    middleware: [
      offset(1),
      flip({
        boundary: section ?? undefined,
        padding: 8,
      }),
      shift({
        boundary: section ?? undefined,
        padding: 8,
      }),
    ],
    whileElementsMounted: autoUpdate,
  });

  useEffect(() => {
    if (downRef.current) {
      refs.setPositionReference(downRef.current);
    }
  }, [downRef, refs]);

  useEffect(() => {
    if (!options) return;
    refs.floating.current?.querySelector("button")?.focus();
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;

      if (
        !refs.floating.current?.contains(target) &&
        !messageRef.current?.contains(target)
      ) {
        setOptions(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOptions(false);
      downRef.current?.focus();
    };
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", onEscape);
    };
  }, [options, downRef, messageRef, refs, setOptions]);

  return (
    <FloatingPortal>
      <ol
        ref={refs.setFloating}
        style={floatingStyles}
        aria-label="Message actions"
        onClick={(event) => event.stopPropagation()}
        className={`flex flex-col items-center border border-borderhl/40 rounded-xl absolute bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_40%)] whitespace-nowrap min-w-fit w-40 p-1 z-50 `}
      >
        {(deleted
          ? [
              { icon: Trash, name: "Delete", onClick: handleDelete },
            ]
          : [
              { icon: Reply, name: "Reply", onClick: handleReply },
              { icon: Copy, name: "Copy text", onClick: handleCopy },
              { icon: SmilePlus, name: "React", onClick: handleReact },
              { icon: Forward, name: "Forward", onClick: handleForward },
              { icon: pinned ? PinOff : Pin, name: pinned ? "Unpin" : "Pin", onClick: handlePin },
              { icon: starred ? StarOff : Star, name: starred ? "Unstar" : "Star", onClick: handleStar },
              { icon: SquareCheck, name: "Select message", onClick: handleSelect },
              { icon: Flag, name: "Report", onClick: handleReport },
              { icon: Trash, name: "Delete", onClick: handleDelete },
            ]
        ).map(({ icon: Icon, name, onClick }) => onClick && (
          <li key={name} className="w-full">
            <button type="button" className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm font-medium hover:bg-borderhl/40 focus-visible:outline-2 focus-visible:outline-pri" onClick={() => {
              setOptions(false);
              downRef.current?.focus();
              void onClick();
            }}>
              <Icon size={16} aria-hidden />
              {name}
            </button>
          </li>
        ))}
      </ol>
    </FloatingPortal>
  );
}
