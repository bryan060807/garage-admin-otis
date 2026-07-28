import { assertServiceName, garageApiErrorResponse, garageApiFetch } from "../../../../garage-api";

export const dynamic = "force-dynamic";

export async function GET(_: Request, { params }: { params: Promise<{ service: string }> }) {
  try {

    const { service } = await params;
    return await garageApiFetch(`/services/${encodeURIComponent(assertServiceName(service))}/health`);
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
