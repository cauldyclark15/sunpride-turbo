import type { Metadata } from "next";
import { Suspense } from "react";
import { ChangeLogsPage } from "@/components/change-logs/change-logs-page";

export const metadata: Metadata = { title: "Change Logs" };

/** SP-0273: every website and Field app update, newest first, for every signed-in role. */
export default function ChangeLogs() {
  return (
    <Suspense fallback={null}>
      <ChangeLogsPage />
    </Suspense>
  );
}
