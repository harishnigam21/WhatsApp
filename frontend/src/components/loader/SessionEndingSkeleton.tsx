export default function SessionEndingSkeleton({ reason }: { reason: "logout" | "lock" }) {
  return (
    <div role="status" className="fixed inset-0 z-[200] grid place-items-center bg-bgpri p-5">
      <div className="w-full max-w-xs space-y-5 rounded-2xl border border-borderhl/40 bg-bgsec p-5">
        <div aria-hidden="true" className="space-y-4 motion-safe:animate-pulse">
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-3">
              <div className="size-10 shrink-0 rounded-full bg-borderhl/35" />
              <div className="flex-1 space-y-2">
                <div className="h-3 w-2/3 rounded-full bg-borderhl/35" />
                <div className="h-2 w-1/2 rounded-full bg-borderhl/25" />
              </div>
            </div>
          ))}
        </div>
        <p className="text-center text-sm font-medium text-txpri">
          {reason === "lock" ? "Locking app…" : "Logging out…"}
        </p>
      </div>
    </div>
  );
}
