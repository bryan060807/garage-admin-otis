import { garageApiErrorResponse, garageApiFetch, requireGarageOperator } from "../../../garage-api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireGarageOperator();
    return await garageApiFetch("/memory/patch-proposals");
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
