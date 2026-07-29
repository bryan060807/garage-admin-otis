import { redirect } from "next/navigation.js";
import { getAibryIdUser } from "../aibry-id-auth";
import ProposalWorkbench from "./ProposalWorkbench";

export const dynamic = "force-dynamic";

function loginUrl() {
  const configuredOrigin = process.env.GARAGE_UI_ORIGIN?.trim();
  if (!configuredOrigin) return "/auth/aibry-id/login";
  return new URL("/auth/aibry-id/login", `${configuredOrigin.replace(/\/+$/, "")}/`).toString();
}

export default async function MemoryProposalsPage() {
  const user = await getAibryIdUser();
  if (!user) redirect(loginUrl());
  return <ProposalWorkbench />;
}
