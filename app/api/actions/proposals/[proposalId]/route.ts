import { assertProposalId } from "../../../../action-route";
import { garageApiErrorResponse, garageApiFetch, requireGarageOperator } from "../../../../garage-api";

export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ proposalId: string }> }) {
  try {
    await requireGarageOperator();
    const { proposalId } = await params;
    return await garageApiFetch(`/actions/proposals/${assertProposalId(proposalId)}`);
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
