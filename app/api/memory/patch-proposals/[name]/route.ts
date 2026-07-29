import { garageApiErrorResponse, garageApiFetch, requireGarageOperator } from "../../../../garage-api";
import { assertMemoryProposalName } from "../../../../memory-proposal-route";

export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    await requireGarageOperator();
    const { name } = await params;
    const proposalName = assertMemoryProposalName(name);
    return await garageApiFetch(`/memory/patch-proposals/${proposalName}`);
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
