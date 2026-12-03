import type { MouseEventHandler, ReactNode } from "react";

export default function RightPartPane({ children, visible = true, className = "", onContextMenu }: {
  children: ReactNode;
  visible?: boolean;
  className?: string;
  onContextMenu?: MouseEventHandler<HTMLElement>;
}) {
  return (
    <section className={visible
      ? `relative min-w-10 grow flex flex-col bg-[color-mix(in_srgb,var(--color-bgpri)_100%,var(--color-borderhl)_10%)] ${className}`
      : "hidden"} onContextMenu={onContextMenu}>
      {children}
    </section>
  );
}
