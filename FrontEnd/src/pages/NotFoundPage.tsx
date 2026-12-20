import { Link } from "react-router-dom";
import { Compass } from "lucide-react";

import { buttonClass, EmptyState, PageHeader, Panel } from "../components/ui";

export function NotFoundPage() {
  return (
    <div className="page">
      <PageHeader title="Page not found" />
      <Panel>
        <EmptyState
          icon={Compass}
          title="This route does not exist"
          description="The page may have moved, or the address was typed incorrectly."
          action={
            <Link to="/" className={buttonClass("primary", "sm")}>
              Back to overview
            </Link>
          }
        />
      </Panel>
    </div>
  );
}
