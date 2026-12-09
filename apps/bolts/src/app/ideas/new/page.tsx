import React from "react";
import { NewIdeaForm } from "../../../components/idea-forms";
import { BoltShell } from "../../../components/bolt-shell";
import { getIdeaLabels } from "../../../lib/idea-feed";

export const dynamic = "force-dynamic";

export default async function NewIdeaPage() {
  const labels = await getIdeaLabels();
  return (
    <BoltShell>
      <NewIdeaForm labelSuggestions={labels} />
    </BoltShell>
  );
}
