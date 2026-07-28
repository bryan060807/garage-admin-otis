import { assertExactFields, assertProposalId, readActionJson } from "../../../../../action-route";
import { assertSameOrigin, garageApiErrorResponse, garageApiFetch, requireGarageOperator } from "../../../../../garage-api";

export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ proposalId: string }> }) {
  try {
    assertSameOrigin(request);
    const operator = await requireGarageOperator();
    const { proposalId } = await params;
    const id = assertProposalId(proposalId);
    const body = await readActionJson(request);
    assertExactFields(body, ["expectedVersion", "confirmation", "reviewNote"]);
    return await garageApiFetch(`/actions/proposals/${id}/approve`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-AIBRY-OPERATOR-ID": operator.id,
      },
      body: JSON.stringify({
        expectedVersion: body.expectedVersion,
        confirmation: body.confirmation,
        ...(body.reviewNote !== undefined ? { reviewNote: body.reviewNote } : {}),
      }),
    });
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
