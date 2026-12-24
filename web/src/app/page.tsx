import Link from "next/link";

// A static landing page keeps the export usable while gameplay is built.
export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-8 px-6 py-16">
      <div className="h-16 w-16 rounded-full bg-amber-400" aria-hidden="true" />
      <div className="space-y-3">
        <p className="text-sm font-semibold uppercase tracking-[0.25em] text-emerald-700">
          Tết 2027
        </p>
        <h1 className="text-5xl font-bold tracking-tight sm:text-6xl">Tết Arena</h1>
        <p className="max-w-xl text-lg text-emerald-950/75">
          The LAN party game is taking shape. The controller, TV display, and
          host panel will arrive in later work.
        </p>
      </div>
      <nav className="flex flex-wrap gap-3" aria-label="Scaffold routes">
        <Link className="rounded-full bg-emerald-800 px-5 py-3 font-medium text-white" href="/tv/">
          TV display
        </Link>
        <Link className="rounded-full border border-emerald-800 px-5 py-3 font-medium" href="/host/">
          Host panel
        </Link>
      </nav>
    </main>
  );
}
