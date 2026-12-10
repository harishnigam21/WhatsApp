import { Contact, setSelectedContactLoading } from "@/redux/slices/ChatSlice";
import { useAppDispatch } from "@/redux/Store";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { UserMinus } from "lucide-react";
import { useState } from "react";
import DeleteContactDialog from "../contact/DeleteContactDialog";

export default function ContactList({
  item,
  setShowContact,
}: {
  item: Contact;
  setShowContact: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  const dispatch = useAppDispatch();
  const router = useRouter();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const openContact = () => {
    dispatch(setSelectedContactLoading(true));
    router.push(`/c=${item._id}`);
    setShowContact(false);
  };

  return (
    <div
      onClick={openContact}
      className="flex p-3 gap-4 rounded-xl items-center cursor-pointer hover:bg-bgsec active:bg-bgsec transition-all"
    >
      <div className="rounded-full overflow-hidden min-h-11 min-w-11 aspect-square bg-pri/70 text-txpri">
        {item.pic ? (
          <Image
            loading="eager"
            src={item.pic}
            width={10}
            height={10}
            alt="user pic"
            className="size-full"
          />
        ) : (
          <div className="size-full p-1 flex items-center justify-center uppercase font-bold">
            {item.name.slice(0, 2)}
          </div>
        )}
      </div>
      <p className="grow break-all line-clamp-1">{item.name}</p>
      {!item.member && (
        <button
          type="button"
          title="Send Invitation"
          onClick={(e) => {
            e.stopPropagation();
            openContact();
          }}
          className="hover:border hover:border-pri rounded-full text-xs py-0.5 px-1 text-pri transition-all font-semibold cursor-pointer"
        >
          Send Invite
        </button>
      )}
      <button
        type="button"
        aria-label={`Delete contact ${item.name}`}
        title="Delete contact"
        onClick={(event) => { event.stopPropagation(); setConfirmDelete(true); }}
        className="rounded-full p-2 text-txsec hover:bg-borderhl/30 hover:text-danger"
      >
        <UserMinus size={17} aria-hidden />
      </button>
      {confirmDelete && <DeleteContactDialog phone={item.fullPhone} name={item.name} onClose={() => setConfirmDelete(false)} />}
    </div>
  );
}
