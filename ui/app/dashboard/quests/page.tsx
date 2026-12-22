import Link from "next/link";
import ButtonAccount from "@/components/ButtonAccount";
import QuestList from "@/components/quests/QuestList";

// The private layout redirects signed-out visitors. This page renders no data of
// its own: the list is fetched from /api/quests, which checks the session itself.
export default function Quests() {
  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-xl mx-auto space-y-8">
        <ButtonAccount />
        <h1 className="text-3xl md:text-4xl font-extrabold">Your quests</h1>
        <QuestList />
        <Link className="link block" href="/dashboard">
          Back to the dashboard
        </Link>
      </section>
    </main>
  );
}
