import { garageApiErrorResponse, garageApiFetch } from "../../garage-api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {

    return await garageApiFetch("/services");
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
