import ConciergeChat from "../components/ConciergeChat";
import { PageHeader } from "../components/ui";

export default function Assistant() {
  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <PageHeader eyebrow="Town assistant" title="Ask about St. Jacobs">
        Answers come only from records published in this portal, with sources you can check. It can highlight places on the map or start a report draft for you to review - it never submits anything on its own. For emergencies call 9-1-1.
      </PageHeader>
      <ConciergeChat />
    </div>
  );
}
