import type { LucideIcon } from "lucide-react";

import { EmptyState, PageHeader, Panel } from "../components/ui";

export function PlaceholderPage({
  title,
  description,
  phase,
  icon,
}: {
  title: string;
  description: string;
  phase: string;
  icon: LucideIcon;
}) {
  return (
    <div className="page">
      <PageHeader title={title} description={description} />
      <Panel>
        <EmptyState
          icon={icon}
          title={`Scheduled for phase ${phase}`}
          description="The shell, navigation, and design system are wired in F1. This screen is implemented and tested in its own phase from Docs/Phase.md."
        />
      </Panel>
    </div>
  );
}
