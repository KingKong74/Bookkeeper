const encoder = new TextEncoder();

async function sameSecret(expected: string, received: string) {
  const [a, b] = await Promise.all([expected, received].map(async value =>
    new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))));
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

Deno.serve(async request => {
  const signingSecret = Deno.env.get('CODEX_ALLOCATION_WORKER_SECRET');
  const org = Deno.env.get('REDBARK_ORG_ID');
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!signingSecret || !org || !url || !serviceKey) return new Response(null, { status: 503 });
  if (!await sameSecret(signingSecret, request.headers.get('X-Bookkeeper-Worker') ?? '')) {
    return new Response(null, { status: 401 });
  }
  if (request.method !== 'GET' && request.method !== 'POST') return new Response(null, { status: 405 });
  const save = request.method === 'POST';
  let reviews;
  if (save) {
    const body = await request.text();
    if (body.length > 200_000) return new Response(null, { status: 413 });
    try { reviews = JSON.parse(body); } catch { return new Response(null, { status: 400 }); }
    if (!Array.isArray(reviews) || reviews.length > 50) return new Response(null, { status: 400 });
  }
  const rpc = save ? 'save_codex_allocation_batch' : 'get_codex_allocation_batch';
  try {
    const result = await fetch(new URL(`/rest/v1/rpc/${rpc}`, url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
      body: JSON.stringify(save ? { target_org: org, reviews } : { target_org: org }),
    });
    if (!result.ok) {
      console.error(`Codex allocation queue operation failed (HTTP ${result.status})`);
      return new Response(null, { status: 502 });
    }
    return save ? new Response(null, { status: 204 }) : new Response(await result.text(), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch {
    return new Response(null, { status: 503 });
  }
});
