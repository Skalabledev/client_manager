"use client";

import { Chat } from "@/components/agent/chat";
import { PageHeader } from "@/components/layout/page-header";

export default function AssistantPage() {
  return (
    <div className="flex h-screen min-h-0 flex-col">
      <PageHeader
        eyebrow="Assistant"
        title="Assistant"
        subtitle="Parlez au CRM : chercher, ajouter, noter, préparer un mail."
      />
      <Chat />
    </div>
  );
}
