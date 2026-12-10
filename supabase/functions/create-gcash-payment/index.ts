// Creates (or re-opens) a PayMongo GCash checkout for one order, or verifies its payment.
// Secrets needed: PAYMONGO_SECRET_KEY, SITE_URLS (comma-separated https site addresses).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase automatically.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.45.4";

const PAYMONGO = "https://api.paymongo.com/v1";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const pmAuth = "Basic " + btoa((Deno.env.get("PAYMONGO_SECRET_KEY") ?? "") + ":");

async function paymongo(method: string, path: string, body?: unknown) {
  const res = await fetch(PAYMONGO + path, {
    method,
    headers: { Authorization: pmAuth, "Content-Type": "application/json", Accept: "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("PayMongo error", res.status, JSON.stringify(data));
    throw new Error(data?.errors?.[0]?.detail || "The payment provider rejected the request.");
  }
  return data.data;
}

// Only send customers back to your own site (SITE_URLS) or to localhost while testing.
function allowedBase(url: string): string | null {
  try {
    const u = new URL(url);
    const origin = u.origin;
    const local = u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
    const listed = (Deno.env.get("SITE_URLS") ?? "").split(",")
      .map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);
    if (!local && !listed.some((s) => new URL(s).origin === origin)) return null;
    return origin + u.pathname.replace(/[^/]*$/, ""); // folder the pages live in, ends with "/"
  } catch { return null; }
}

function paidPayment(session: any) {
  const p = (session?.attributes?.payments ?? []).find((x: any) => x?.attributes?.status === "paid");
  return p ? { ref: p.id as string, amount: p.attributes.amount as number } : null;
}

async function settleIfPaid(orderId: number, session: any) {
  const p = paidPayment(session);
  if (!p) return null;
  const { data, error } = await db.rpc("mark_order_paid", {
    p_order_id: orderId, p_ref: p.ref, p_amount_centavos: p.amount,
  });
  if (error) throw new Error(error.message);
  return data as string;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    if (!Deno.env.get("PAYMONGO_SECRET_KEY")) return json({ error: "Payments are not configured yet." }, 500);

    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: u } = await db.auth.getUser(token);
    if (!u?.user) return json({ error: "Please sign in again." }, 401);

    const { order_id, return_url, action } = await req.json();
    const orderId = Number(order_id);
    if (!Number.isInteger(orderId)) return json({ error: "Invalid order." }, 400);

    const { data: order } = await db.from("orders")
      .select("id,user_id,status,total,payment_method,checkout_session_id,order_items(quantity,unit_price,product_variants(color,size,products(name)))")
      .eq("id", orderId).maybeSingle();
    if (!order || order.user_id !== u.user.id) return json({ error: "Order not found." }, 404);
    if (order.payment_method !== "gcash") return json({ error: "This order is not a GCash order." }, 400);

    // Look at the existing checkout (if any): it may already be paid, or still open
    let existing: any = null;
    if (order.checkout_session_id) {
      try { existing = await paymongo("GET", "/checkout_sessions/" + order.checkout_session_id); } catch (_) { /* create a new one */ }
    }
    if (existing && order.status === "pending") await settleIfPaid(orderId, existing);

    const { data: fresh } = await db.from("orders").select("status").eq("id", orderId).single();
    const status = fresh?.status ?? order.status;
    if (action === "verify") return json({ status });
    if (status === "paid") return json({ status, already_paid: true });
    if (status !== "pending") return json({ error: "This order is " + status + " and can no longer be paid." }, 409);

    if (existing?.attributes?.status === "active" && existing.attributes.checkout_url) {
      return json({ checkout_url: existing.attributes.checkout_url, status });
    }

    const base = allowedBase(String(return_url ?? ""));
    if (!base) return json({ error: "This website address is not allowed for payments (see SITE_URLS)." }, 400);

    const items = (order.order_items ?? []).map((i: any) => {
      const v = i.product_variants ?? {};
      return `${i.quantity} x ${v.products?.name ?? "Item"} (${v.color}, ${v.size})`;
    }).join("; ");

    const session = await paymongo("POST", "/checkout_sessions", {
      data: {
        attributes: {
          line_items: [{
            currency: "PHP",
            amount: Math.round(Number(order.total) * 100), // centavos
            name: `Stratos Clothing order #${orderId}`,
            description: items.slice(0, 250),
            quantity: 1,
          }],
          payment_method_types: ["gcash"],
          description: `Stratos Clothing order #${orderId}`,
          reference_number: `STRATOS-${orderId}`,
          send_email_receipt: false,
          show_description: true,
          show_line_items: true,
          success_url: `${base}orders.html?gcash=success&order=${orderId}`,
          cancel_url: `${base}orders.html?gcash=cancelled&order=${orderId}`,
          metadata: { order_id: String(orderId) },
        },
      },
    });
    await db.from("orders").update({ checkout_session_id: session.id }).eq("id", orderId);
    return json({ checkout_url: session.attributes.checkout_url, status });
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message || "Could not start the GCash payment." }, 500);
  }
});
