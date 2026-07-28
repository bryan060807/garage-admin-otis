import { createLogoutResponse } from "../../../aibry-id-auth";

export const dynamic = "force-dynamic";

export async function GET() {
  return createLogoutResponse();
}

export async function POST() {
  return createLogoutResponse();
}
