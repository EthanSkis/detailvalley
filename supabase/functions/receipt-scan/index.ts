// Reads a receipt (photo or PDF) for the Expenses page and returns what's on it:
// vendor, date, totals and line items, each with an expense category and, when
// it's a product already in Inventory, which one.
//
//   POST { path }   path of the file in the private "receipts" bucket
//     -> { receipt: { vendor, date, subtotal, tax, shipping, total, items: [...], notes } }
//
// Owner only: the caller's session token must belong to someone in public.admins
// (checked here, so the function is deployed without the gateway JWT check, like
// the others). The Claude call uses the ANTHROPIC_API_KEY secret, which never
// reaches the browser.
import { createClient } from "jsr:@supabase/supabase-js@2";
import Anthropic from "npm:@anthropic-ai/sdk@1.15.0";

const SITE = "https://detailvalley.com";
const ALLOWED_ORIGINS = ["https://detailvalley.com", "https://www.detailvalley.com", "https://ethanskis.github.io"];
const MAX_BYTES = 15 * 1024 * 1024;

// Keep in step with EXPENSE_CATS in admin.html.
const CATEGORIES = ["Supplies", "Equipment", "Gas", "Insurance", "Phone & software", "Marketing", "Fees", "Other"];
const MEDIA: Record<string, string> = {
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", pdf: "application/pdf",
};

function cors(origin: string | null) {
  const allow = origin && (ALLOWED_ORIGINS.includes(origin) || origin.startsWith("http://localhost")) ? origin : SITE;
  return { "Access-Control-Allow-Origin": allow, "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info", "Vary": "Origin" };
}
const json = (body: unknown, status: number, origin: string | null) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "Content-Type": "application/json" } });

const num = { anyOf: [{ type: "number" }, { type: "null" }] };
const str = { anyOf: [{ type: "string" }, { type: "null" }] };
const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["is_receipt", "vendor", "date", "subtotal", "tax", "shipping", "total", "items", "notes"],
  properties: {
    is_receipt: { type: "boolean", description: "False if this isn't a receipt, invoice or order confirmation." },
    vendor: { ...str, description: "Store or seller, e.g. 'Home Depot', 'Amazon'." },
    date: { ...str, description: "Purchase date as YYYY-MM-DD, or null if not shown." },
    subtotal: num, tax: num,
    shipping: { ...num, description: "Shipping or delivery charge, if any." },
    total: { ...num, description: "What was actually paid, in USD." },
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "quantity", "unit", "amount", "category", "inventory_id"],
        properties: {
          name: { type: "string", description: "Short plain name, e.g. 'Microfiber towels, 24 pack'." },
          quantity: { ...num, description: "How many were bought, if shown." },
          unit: { ...str, description: "What one of them is: bottle, gallon, pack, each..." },
          amount: { ...num, description: "Line price in USD before tax (quantity already multiplied in)." },
          category: { type: "string", enum: CATEGORIES },
          inventory_id: { ...str, description: "id from the inventory list if this is the same product, else null." },
        },
      },
    },
    notes: { ...str, description: "Anything the owner should double-check, in one short sentence. Null if nothing." },
  },
};

const SYSTEM = `You read receipts for Detail Valley, a one-person mobile car detailing business in Idaho, so the owner can log business expenses.

Extract what the receipt actually shows. Never invent numbers: use null when a value isn't printed or legible. Amounts are USD numbers without symbols.

Categories:
- Supplies: things used up on jobs (chemicals, soaps, presoak, towels, pads, brushes, gloves, bags).
- Equipment: tools that last (pressure washer, extractor, vacuum, polisher, hoses, foam cannon, generator, buckets).
- Gas: fuel. Fees: filing fees, licenses, bank or card fees. Marketing: flyers, signs, ads, cards. Phone & software: phone bill, apps, subscriptions. Insurance: insurance. Other: anything else.

Personal items (groceries, clothes, snacks) still get listed, categorized Other, and mentioned in notes so the owner can untick them.

If an item is the same product as one in the inventory list, set inventory_id to that id; otherwise null.`;

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "method" }, 405, origin);

  // Who's asking: their session token must belong to someone in public.admins.
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = token ? await sb.auth.getUser(token) : { data: { user: null } };
  if (!who?.user) return json({ error: "signed_out" }, 401, origin);
  const { data: adminRow } = await sb.from("admins").select("user_id").eq("user_id", who.user.id).maybeSingle();
  if (!adminRow) return json({ error: "forbidden" }, 403, origin);
  if (!Deno.env.get("ANTHROPIC_API_KEY")) return json({ error: "no_key" }, 503, origin);

  let path = "";
  try { path = String((await req.json()).path ?? ""); } catch { /* fall through */ }
  if (!/^[\w\-/.]{1,300}$/.test(path) || path.includes("..")) return json({ error: "bad_path" }, 400, origin);
  const ext = path.split(".").pop()!.toLowerCase();
  const mediaType = MEDIA[ext];
  if (!mediaType) return json({ error: "file_type" }, 400, origin);

  const { data: file, error: dlErr } = await sb.storage.from("receipts").download(path);
  if (dlErr || !file) return json({ error: "not_found" }, 404, origin);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length > MAX_BYTES) return json({ error: "too_big" }, 413, origin);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const data = btoa(bin);

  const { data: inv } = await sb.from("inventory_items").select("id,name,unit");
  const invList = (inv ?? []).map((i) => `${i.id} | ${i.name} | ${i.unit}`).join("\n") || "(empty)";

  const fileBlock = mediaType === "application/pdf"
    ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data } }
    : { type: "image" as const, source: { type: "base64" as const, media_type: mediaType as "image/jpeg", data } };

  const client = new Anthropic();
  try {
    const msg = await client.beta.messages.create({
      // Sonnet 5.5: strong at reading photos and PDFs, about half Opus's price. On a
      // refusal the API retries on Anthropic's recommended fallback model.
      model: "claude-sonnet-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
      system: SYSTEM,
      messages: [{
        role: "user",
        content: [
          fileBlock,
          { type: "text", text: `Inventory list (id | name | unit):\n${invList}\n\nRead this receipt.` },
        ],
      }],
    });
    if (msg.stop_reason === "refusal") return json({ error: "refused" }, 422, origin);
    if (msg.stop_reason === "max_tokens") return json({ error: "too_long" }, 422, origin);
    const text = msg.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return json({ error: "empty" }, 502, origin);
    const receipt = JSON.parse(text.text);
    // Only ids that really are in Inventory survive.
    const ids = new Set((inv ?? []).map((i) => i.id));
    for (const it of receipt.items ?? []) if (it.inventory_id && !ids.has(it.inventory_id)) it.inventory_id = null;
    return json({ receipt }, 200, origin);
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return json({ error: "bad_key" }, 502, origin);
    if (e instanceof Anthropic.RateLimitError) return json({ error: "busy" }, 429, origin);
    if (e instanceof Anthropic.APIError) return json({ error: "claude", status: e.status }, 502, origin);
    if (e instanceof SyntaxError) return json({ error: "unreadable" }, 502, origin);
    throw e;
  }
});
