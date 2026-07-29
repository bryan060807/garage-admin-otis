import { GarageApiError } from "./garage-api.ts";

const MAX_ACTION_BODY_BYTES = 32 * 1024;
const PROPOSAL_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function assertProposalId(value: string): string {
  if (!PROPOSAL_ID.test(value)) {
    throw new GarageApiError("Invalid proposal ID.", 400);
  }
  return value;
}

export async function readActionJson(request: Request): Promise<Record<string, unknown>> {
  if (!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get("content-type") || "")) {
    throw new GarageApiError("Content-Type must be application/json.", 415);
  }
  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_ACTION_BODY_BYTES) {
    throw new GarageApiError("JSON request body is too large.", 413);
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_ACTION_BODY_BYTES) {
    throw new GarageApiError("JSON request body is too large.", 413);
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new GarageApiError("Request body must contain valid JSON.", 400);
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new GarageApiError("A JSON object is required.", 400);
  }
  return value as Record<string, unknown>;
}

export function assertExactFields(body: Record<string, unknown>, allowedFields: string[]) {
  if (Object.keys(body).some((key) => !allowedFields.includes(key))) {
    throw new GarageApiError("Unknown request fields are not allowed.", 400);
  }
}
