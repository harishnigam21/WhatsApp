export default function Loading() {
  return (
    <section
      role="status"
      className="relative flex grow items-center justify-center bg-[color-mix(in_srgb,var(--color-bgpri)_10%,var(--color-bgsec)_100%)] p-4"
    >
      <span className="sr-only">Loading contact form</span>
      <div aria-hidden="true" className="absolute right-1 top-1 size-8 rounded-full bg-borderhl/30 motion-safe:animate-pulse" />
      <div
        aria-hidden="true"
        className="flex w-full max-w-100 flex-col items-center gap-4 rounded-2xl bg-bgpri/25 p-2 motion-safe:animate-pulse md:p-4"
      >
        <div className="my-3 h-8 w-44 rounded-lg bg-borderhl/35" />
        <div className="h-11 w-95/100 rounded-full bg-borderhl/25 sm:w-8/10" />
        <div className="flex w-95/100 gap-2 sm:w-8/10">
          <div className="h-11 w-20 rounded-full bg-borderhl/25" />
          <div className="h-11 flex-1 rounded-full bg-borderhl/25" />
        </div>
        <div className="ml-2 h-3 w-24 self-start rounded bg-borderhl/30" />
        <div className="mb-3 mt-1 h-8 w-25 rounded-full bg-pri/25" />
      </div>
    </section>
  );
}
