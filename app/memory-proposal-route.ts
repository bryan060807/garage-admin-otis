import { assertExactFields, readActionJson } from "./action-route.ts";
import { GarageApiError } from "./garage-api.ts";

const MEMORY_PROPOSAL_NAME = /^(?=.{1,240}$)[A-Za-z0-9][A-Za-z0-9._-]*\.patch\.md$/;

export function assertMemoryProposalName(value: string): string {
  if (
    !MEMORY_PROPOSAL_NAME.test(value) ||
    value.includes("..") ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("%")
  ) {
    throw new GarageApiError("Invalid memory proposal filename.", 400);
  }
  return value;
}

export async function readMemoryProposalMutation(
  request: Request,
  action: "APPLY" | "NEUTRALIZE",
  name: string,
) {
  const body = await readActionJson(request);
  assertExactFields(body, ["confirmation"]);
  const expected = `${action} ${name}`;
  if (body.confirmation !== expected) {
    throw new GarageApiError(`confirmation must exactly equal: ${expected}`, 400);
  }
  return { confirmation: expected };
}
