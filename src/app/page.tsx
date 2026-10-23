
import Link from "next/link";

export default function Home() {
  return (
    <main className="min-h-screen bg-[#f7f8f4] text-[#203b32]">
      <nav className="mx-auto flex max-w-7xl items-center justify-between px-6 py-6">
        <Link href="/" className="text-2xl font-bold tracking-tight">
          Med<span className="text-[#729779]">Cloud</span>
        </Link>
        <Link
          href="/sign-in"
          className="rounded-full border border-[#d8e1d6] px-5 py-2.5 text-sm font-medium hover:bg-white"
        >
          Sign in
        </Link>
      </nav>

      <section className="mx-auto grid max-w-7xl items-center gap-12 px-6 pb-20 pt-16 md:grid-cols-2 md:pt-24">
        <div>
          <p className="mb-6 inline-flex rounded-full bg-[#e6eee3] px-4 py-2 text-sm font-medium text-[#476b4d]">
            Your health, thoughtfully organised
          </p>

          <h1 className="max-w-xl text-5xl font-semibold leading-tight tracking-tight md:text-7xl">
            Never miss a dose. Feel more in control.
          </h1>

          <p className="mt-6 max-w-lg text-lg leading-8 text-[#6b7d73]">
            Keep your medicines, schedules and daily progress together in one
            simple space, designed for you and the people who care about you.
          </p>

          <div className="mt-9 flex flex-wrap gap-4">
            <Link
              href="/get-started"
              className="rounded-full bg-[#315b43] px-7 py-3.5 font-medium text-white transition hover:bg-[#244832]"
            >
              Get started →
            </Link>
            <a
              href="#features"
              className="rounded-full border border-[#d8e1d6] px-7 py-3.5 font-medium hover:bg-white"
            >
              Explore features
            </a>
          </div>

          <p className="mt-5 text-sm text-[#849187]">
            Simple routines. Clear reminders. Better organisation.
          </p>
        </div>

        <div className="rounded-[2rem] border border-[#e4e9df] bg-white p-6 shadow-sm md:p-8">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-[#829087]">YOUR DAILY OVERVIEW</p>
              <h2 className="mt-2 text-2xl font-semibold">A little more organised.</h2>
            </div>
            <span className="rounded-2xl bg-[#edf3e9] p-3 text-2xl">✳</span>
          </div>

          <div className="mt-8 rounded-2xl bg-[#f5f7f1] p-5">
            <p className="text-sm text-[#718174]">TODAY&apos;S ROUTINE</p>
            <div className="mt-4 flex items-center gap-4">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white text-xl">☀</span>
              <div className="flex-1">
                <p className="font-medium">Morning routine</p>
                <p className="mt-1 text-sm text-[#849187]">Your scheduled medicines</p>
              </div>
              <span className="text-sm font-medium text-[#527857]">Stay on track</span>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-4">
            <div className="rounded-2xl border border-[#e7ebe4] p-5">
              <p className="text-sm text-[#849187]">MEDICINES</p>
              <p className="mt-3 text-xl font-semibold">Your list</p>
              <p className="mt-1 text-sm text-[#849187]">In one place</p>
            </div>
            <div className="rounded-2xl border border-[#e7ebe4] p-5">
              <p className="text-sm text-[#849187]">PROGRESS</p>
              <p className="mt-3 text-xl font-semibold">Daily tracking</p>
              <p className="mt-1 text-sm text-[#849187]">One day at a time</p>
            </div>
          </div>

          <p className="mt-5 text-center text-xs text-[#929c91]">
            A preview of the MedCloud experience
          </p>
        </div>
      </section>

      <section id="features" className="border-t border-[#e5e9e0] bg-white">
        <div className="mx-auto max-w-7xl px-6 py-16">
          <p className="text-sm font-semibold uppercase tracking-widest text-[#729779]">
            Made for everyday care
          </p>
          <h2 className="mt-3 text-3xl font-semibold">
            Everything feels easier when it is organised.
          </h2>

          <div className="mt-9 grid gap-5 md:grid-cols-3">
            {[
              {
                icon: "◷",
                title: "Medicine schedules",
                description: "Keep medicine names, dosage details and timings organised.",
              },
              {
                icon: "♡",
                title: "Dose tracking",
                description: "Record taken or skipped doses and review your progress.",
              },
              {
                icon: "☁",
                title: "Cloud-ready storage",
                description: "Your data is kept per account, and can be stored in Amazon DynamoDB.",
              },
            ].map((feature) => (
              <article
                key={feature.title}
                className="rounded-2xl border border-[#e5e9e0] p-6"
              >
                <span className="text-2xl text-[#729779]">{feature.icon}</span>
                <h3 className="mt-4 text-lg font-semibold">{feature.title}</h3>
                <p className="mt-2 leading-7 text-[#78867c]">
                  {feature.description}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <footer className="mx-auto max-w-7xl px-6 py-7 text-sm text-[#849187]">
        MedCloud · A student cloud-computing project
      </footer>
    </main>
  );
}
