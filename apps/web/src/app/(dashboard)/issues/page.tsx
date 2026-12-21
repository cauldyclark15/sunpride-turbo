import type { Metadata } from "next";
import { ProjectIssuesPage } from "@/components/issues/projects-page";
export const metadata: Metadata = { title: "Issues" };
export default function IssuePage() {
  return <ProjectIssuesPage />;
}
