import Link from "next/link";
import ButtonAccount from "@/components/ButtonAccount";
import QuestEditorForm from "@/components/quests/QuestEditorForm";

export default function NewQuest() {
  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-2xl mx-auto space-y-8">
        <ButtonAccount />
        <Link className="link block" href="/dashboard/quests">
          Back to your quests
        </Link>
        <h1 className="text-3xl md:text-4xl font-extrabold">New quest</h1>
        <QuestEditorForm initial={null} />
      </section>
    </main>
  );
}
