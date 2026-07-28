import { assertExactFields, readActionJson } from "../../../action-route";
import { assertSameOrigin, assertServiceName, garageApiErrorResponse, garageApiFetch, requireGarageOperator, GarageApiError } from "../../../garage-api";

export const dynamic = "force-dynamic";

const STATES = new Set(["proposed", "approved", "rejected", "expired"]);

export async function GET(request: Request) {
  try {
    await requireGarageOperator();
    const url = new URL(request.url);
    const query = new URLSearchParams();
    for (const [key, value] of url.searchParams) {
      if (query.has(key) || !["state", "serviceName"].includes(key)) {
        throw new GarageApiError("Invalid proposal filters.", 400);
      }
      if (key === "state") {
        if (!STATES.has(value)) throw new GarageApiError("Invalid proposal state.", 400);
        query.set(key, value);
      } else {
        query.set(key, assertServiceName(value));
      }
    }
    return await garageApiFetch(`/actions/proposals${query.size ? `?${query}` : ""}`);
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const operator = await requireGarageOperator();
    const body = await readActionJson(request);
    assertExactFields(body, ["actionType", "serviceName", "reason", "evidenceRefs", "idempotencyKey"]);
    if (
      body.actionType !== "restart-service" ||
      typeof body.serviceName !== "string" ||
      typeof body.reason !== "string" ||
      !Array.isArray(body.evidenceRefs) ||
      typeof body.idempotencyKey !== "string"
    ) {
      throw new GarageApiError("Invalid restart proposal.", 400);
    }

    return await garageApiFetch("/actions/proposals", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-AIBRY-OPERATOR-ID": operator.id,
      },
      body: JSON.stringify({
        actionType: "restart-service",
        serviceName: assertServiceName(body.serviceName),
        reason: body.reason,
        evidenceRefs: body.evidenceRefs,
        idempotencyKey: body.idempotencyKey,
      }),
    });
  } catch (error) {
    return garageApiErrorResponse(error);
  }
}
