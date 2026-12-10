// Receives PayMongo's "checkout_session.payment.paid" event and marks the order as paid.
// Deploy WITHOUT JWT check (PayMongo is not a signed-in user):  supabase functions deploy paymongo-webhook --no-verify-jwt
// Secrets needed: PAYMONGO_WEBHOOK_SECRET (whsk_...)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

async function hmacHex(secret: string, message: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const secret = Deno.env.get("PAYMONGO_WEBHOOK_SECRET");
  if (!secret) return new Response("Webhook not configured", { status: 500 });

  const raw = await req.text(); // must be the untouched body
  const parts = Object.fromEntries((req.headers.get("Paymongo-Signature") ?? "").split(",")
    .map((p) => { const i = p.indexOf("="); return [p.slice(0, i).trim(), p.slice(i + 1).trim()]; }));
  const expected = await hmacHex(secret, `${parts.t}.${raw}`);
  const ok = [parts.te, parts.li].some((s) => s && safeEqual(s, expected));
  if (!ok) return new Response("Invalid signature", { status: 400 });

  let event: any;
  try { event = JSON.parse(raw); } catch { return new Response("Bad JSON", { status: 400 }); }

  const attrs = event?.data?.attributes;
  if (attrs?.type !== "checkout_session.payment.paid") return new Response("ignored", { status: 200 });

  const session = attrs.data;
  const orderId = Number(session?.attributes?.metadata?.order_id);
  const payment = (session?.attributes?.payments ?? []).find((p: any) => p?.attributes?.status === "paid")
    ?? session?.attributes?.payments?.[0];
  if (!Number.isInteger(orderId) || !payment) return new Response("ignored", { status: 200 });

  const { data, error } = await db.rpc("mark_order_paid", {
    p_order_id: orderId, p_ref: payment.id, p_amount_centavos: payment.attributes.amount,
  });
  if (error) {
    console.error("mark_order_paid failed", error.message);
    return new Response("db error", { status: 500 }); // PayMongo will retry
  }
  console.log(`order ${orderId}: ${data}`);
  return new Response("ok", { status: 200 });
});
