import { assertSameOrigin, assertServiceName, garageApiErrorResponse, garageApiFetch, requireGarageOperator, GarageApiError } from "../../garage-api";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const operator = await requireGarageOperator();
    let body: Record<string, unknown>;
    try {
      body = await request.json() as Record<string, unknown>;
    } catch {
      throw new GarageApiError("Invalid restart proposal.", 400);
    }
    const serviceName = assertServiceName(typeof body.serviceName === "string" ? body.serviceName : "");
    const host = body.host === "windows" || body.host === "fedora" ? body.host : null;
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 280) : "";
    if (body.actionType !== "restart-service" || !host || !reason) {
      throw new GarageApiError("Invalid restart proposal.", 400);
    }

    return await garageApiFetch("/api/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        actionType: "restart-service",
        serviceName,
        host,
        requestedBy: operator.email,
        reason,
      }),
    });
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
