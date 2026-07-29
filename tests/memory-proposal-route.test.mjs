import assert from "node:assert/strict";
import test from "node:test";

import {
  assertMemoryProposalName,
  readMemoryProposalMutation,
} from "../app/memory-proposal-route.ts";
import { GarageApiError } from "../app/garage-api.ts";

const proposalName = "2026-07-29-memory-review.patch.md";

function request(body) {
  return new Request("http://127.0.0.1:5173/api/memory/patch-proposals/example/apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("the app filename boundary rejects raw and encoded traversal", () => {
  assert.equal(assertMemoryProposalName(proposalName), proposalName);
  for (const invalid of ["../x.patch.md", "..\\x.patch.md", "nested/x.patch.md", "%2e%2e%2fx.patch.md", "x.md"]) {
    assert.throws(() => assertMemoryProposalName(invalid), GarageApiError);
  }
});

test("memory mutations require the exact filename-bound confirmation", async () => {
  await assert.rejects(
    readMemoryProposalMutation(request({}), "APPLY", proposalName),
    (error) => error instanceof GarageApiError && error.status === 400,
  );
  assert.deepEqual(
    await readMemoryProposalMutation(
      request({ confirmation: `APPLY ${proposalName}` }),
      "APPLY",
      proposalName,
    ),
    { confirmation: `APPLY ${proposalName}` },
  );
  await assert.rejects(
    readMemoryProposalMutation(
      request({ confirmation: `NEUTRALIZE ${proposalName}`, extra: true }),
      "NEUTRALIZE",
      proposalName,
    ),
    (error) => error instanceof GarageApiError && error.status === 400,
  );
});
