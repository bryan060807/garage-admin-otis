import { createLoginResponse } from "../../../aibry-id-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  return createLoginResponse();
}
