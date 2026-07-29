import { assertSameOrigin, garageApiErrorResponse, garageApiFetch, requireGarageOperator } from "../../../../../garage-api";
import { assertMemoryProposalName, readMemoryProposalMutation } from "../../../../../memory-proposal-route";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    assertSameOrigin(request);
    const operator = await requireGarageOperator();
    const { name } = await params;
    const proposalName = assertMemoryProposalName(name);
    const body = await readMemoryProposalMutation(request, "NEUTRALIZE", proposalName);
    return await garageApiFetch(`/memory/patch-proposals/${proposalName}/neutralize`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-AIBRY-OPERATOR-ID": operator.id,
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
