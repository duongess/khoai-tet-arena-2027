import Link from "next/link";

// Reserve the host route without implying that match controls exist yet.
export default function HostPage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center gap-5 px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-widest text-emerald-700">Tết Arena</p>
      <h1 className="text-4xl font-bold">Host panel</h1>
      <p className="text-lg text-emerald-950/75">Match controls are coming soon.</p>
      <Link className="font-semibold text-emerald-800 underline" href="/">Back to home</Link>
    </main>
  );
}
