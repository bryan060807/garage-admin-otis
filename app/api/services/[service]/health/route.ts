import { assertServiceName, garageApiErrorResponse, garageApiFetch, requireGarageOperator } from "../../../../garage-api";

export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ service: string }> }) {
  try {
    await requireGarageOperator();
    const { service } = await params;
    return await garageApiFetch(`/api/services/${encodeURIComponent(assertServiceName(service))}/health`);
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
