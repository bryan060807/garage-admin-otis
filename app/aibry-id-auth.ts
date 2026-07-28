import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers.js";

const ISSUER = "https://id.aibry.shop";
const CLIENT_ID = "otis-public-web";
const CALLBACK_URL = "https://otis.aibrylabs.com/auth/aibry-id/callback";
const SESSION_COOKIE = "__Host-otis_session";
const TRANSACTION_COOKIE = "__Host-otis_oidc";
const SESSION_SECONDS = 12 * 60 * 60;
const TRANSACTION_SECONDS = 10 * 60;

type AibryIdUser = {
  sub: string;
  email: string;
  name: string;
  displayName: string;
};

type SignedEnvelope<T> = {
  payload: T;
  issuedAt: number;
  expiresAt: number;
};

function base64url(value: Buffer | string) {
  return Buffer.from(value).toString("base64url");
}

function sessionSecret() {
  const secret = process.env.AIBRY_ID_SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error("AIBRY_ID_SESSION_SECRET must contain at least 32 characters.");
  }
  return secret;
}

function sign<T>(payload: T, ttlSeconds: number) {
  const now = Math.floor(Date.now() / 1000);
  const envelope: SignedEnvelope<T> = {
    payload,
    issuedAt: now,
    expiresAt: now + ttlSeconds,
  };
  const encoded = base64url(JSON.stringify(envelope));
  const signature = createHmac("sha256", sessionSecret()).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

function verify<T>(value: string | undefined): T | null {
  if (!value) return null;
  const [encoded, suppliedSignature] = value.split(".");
  if (!encoded || !suppliedSignature) return null;
  const expectedSignature = createHmac("sha256", sessionSecret()).update(encoded).digest("base64url");
  const supplied = Buffer.from(suppliedSignature);
  const expected = Buffer.from(expectedSignature);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
  try {
    const envelope = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SignedEnvelope<T>;
    if (!envelope.expiresAt || envelope.expiresAt <= Math.floor(Date.now() / 1000)) return null;
    return envelope.payload;
  } catch {
    return null;
  }
}

function cookie(name: string, value: string, maxAge: number) {
  return [
    `${name}=${value}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    "Secure",
    "SameSite=Lax",
  ].join("; ");
}

function clearCookie(name: string) {
  return `${name}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax`;
}

function allowedEmail() {
  const email = (process.env.OTIS_ALLOWED_EMAIL || process.env.GARAGE_OPERATOR_ID || "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    throw new Error("OTIS_ALLOWED_EMAIL or GARAGE_OPERATOR_ID must contain the authorized AIBRY ID email.");
  }
  return email;
}

export async function getAibryIdUser(): Promise<AibryIdUser | null> {
  const store = await cookies();
  const user = verify<AibryIdUser>(store.get(SESSION_COOKIE)?.value);
  if (!user || user.email.toLowerCase() !== allowedEmail()) return null;
  return user;
}

export function createLoginResponse() {
  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const authorization = new URL(`${ISSUER}/oauth/authorize`);
  authorization.searchParams.set("client_id", CLIENT_ID);
  authorization.searchParams.set("redirect_uri", CALLBACK_URL);
  authorization.searchParams.set("response_type", "code");
  authorization.searchParams.set("scope", "openid profile email");
  authorization.searchParams.set("state", state);
  authorization.searchParams.set("code_challenge", challenge);
  authorization.searchParams.set("code_challenge_method", "S256");

  return new Response(null, {
    status: 302,
    headers: {
      Location: authorization.toString(),
      "Set-Cookie": cookie(TRANSACTION_COOKIE, sign({ state, verifier }, TRANSACTION_SECONDS), TRANSACTION_SECONDS),
      "Cache-Control": "no-store",
    },
  });
}

export async function createCallbackResponse(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const store = await cookies();
  const transaction = verify<{ state: string; verifier: string }>(store.get(TRANSACTION_COOKIE)?.value);
  if (!code || !state || !transaction || transaction.state !== state) {
    return new Response("Invalid or expired AIBRY ID login transaction.", { status: 400 });
  }

  const tokenResponse = await fetch(`${ISSUER}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: CLIENT_ID,
      redirect_uri: CALLBACK_URL,
      code,
      code_verifier: transaction.verifier,
    }),
    cache: "no-store",
  });
  if (!tokenResponse.ok) {
    return new Response("AIBRY ID token exchange failed.", { status: 502 });
  }
  const tokenPayload = await tokenResponse.json() as { access_token?: string };
  if (!tokenPayload.access_token) {
    return new Response("AIBRY ID did not return an access token.", { status: 502 });
  }

  const userResponse = await fetch(`${ISSUER}/oauth/userinfo`, {
    headers: { Authorization: `Bearer ${tokenPayload.access_token}` },
    cache: "no-store",
  });
  if (!userResponse.ok) {
    return new Response("AIBRY ID user verification failed.", { status: 502 });
  }
  const claims = await userResponse.json() as { sub?: string; email?: string; name?: string };
  const email = claims.email?.trim().toLowerCase();
  if (!claims.sub || !email || email !== allowedEmail()) {
    return new Response("This AIBRY ID account is not authorized for Otis.", { status: 403 });
  }

  const user: AibryIdUser = {
    sub: claims.sub,
    email,
    name: claims.name?.trim() || email,
    displayName: claims.name?.trim() || email,
  };
  const headers = new Headers({
    Location: "/",
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", cookie(SESSION_COOKIE, sign(user, SESSION_SECONDS), SESSION_SECONDS));
  headers.append("Set-Cookie", clearCookie(TRANSACTION_COOKIE));
  return new Response(null, { status: 302, headers });
}

export function createLogoutResponse() {
  return new Response(null, {
    status: 302,
    headers: {
      Location: "/auth/aibry-id/login",
      "Set-Cookie": clearCookie(SESSION_COOKIE),
      "Cache-Control": "no-store",
    },
  });
}
