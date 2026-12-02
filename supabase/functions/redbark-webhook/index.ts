type Config = {
  signingSecret: string;
  orgId: string;
  accountMap: Record<string, string>;
  supabaseUrl: string;
  serviceRoleKey: string;
};

type Transaction = {
  id?: unknown;
  amount?: unknown;
  currency?: unknown;
  status?: unknown;
  description?: unknown;
  account_public_id?: unknown;
  local_date?: unknown;
};

const encoder = new TextEncoder();
const maxBodyBytes = 4 * 1024 * 1024;

async function validSignature(request: Request, body: Uint8Array, secret: string) {
  const timestamp = request.headers.get('X-Redbark-Timestamp') ?? '';
  const signature = request.headers.get('X-Redbark-Signature') ?? '';
  if (!/^\d{10}$/.test(timestamp) || Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  if (!/^sha256=[\da-f]{64}$/i.test(signature)) return false;

  const prefix = encoder.encode(`${timestamp}.`);
  const message = new Uint8Array(prefix.length + body.length);
  message.set(prefix);
  message.set(body, prefix.length);
  const digest = Uint8Array.from(signature.slice(7).match(/../g)!, byte => parseInt(byte, 16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, digest, message);
}

const response = (status: number, message: string) => new Response(message, {
  status,
  headers: { 'Cache-Control': 'no-store', 'Content-Type': 'text/plain; charset=utf-8' },
});

export async function handleRedbarkWebhook(request: Request, config: Config, fetcher = fetch) {
  if (request.method !== 'POST') return response(405, 'POST required');
  const { signingSecret, orgId, accountMap, supabaseUrl, serviceRoleKey } = config;
  if (!signingSecret || !orgId || !accountMap || !supabaseUrl || !serviceRoleKey) {
    return response(503, 'Receiver is not configured');
  }

  if (Number(request.headers.get('Content-Length')) > maxBodyBytes) return response(413, 'Payload too large');
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.byteLength > maxBodyBytes) return response(413, 'Payload too large');
  if (!await validSignature(request, body, signingSecret)) return response(401, 'Invalid signature');

  let event;
  try {
    event = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return response(400, 'Invalid JSON');
  }
  if (event?.object !== 'event' || typeof event.type !== 'string') return response(400, 'Invalid event');
  if (event.type !== 'transactions.synced') return response(200, 'Ignored event type');
  if (!Array.isArray(event.data?.new) || !Array.isArray(event.data?.updated)) {
    return response(400, 'Invalid transaction batch');
  }
  // Corrections need separate reconciliation to protect existing ledger allocations.
  if (event.data.updated.length) return response(422, 'Transaction corrections require reconciliation');

  const rows = [];
  for (const transaction of event.data.new as Transaction[]) {
    if (transaction?.status === 'pending') continue;
    const { id, amount, currency, status, description, account_public_id: sourceAccount, local_date: date } = transaction ?? {};
    if (status !== 'posted' || typeof id !== 'string' || !id ||
      typeof sourceAccount !== 'string' || !sourceAccount.startsWith('acct_') ||
      typeof amount !== 'number' || !Number.isSafeInteger(amount) || Math.abs(amount) > 999_999_999_999 ||
      currency !== 'aud' || typeof description !== 'string' || typeof date !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return response(422, 'Invalid or unsupported transaction');
    }
    if (!Object.hasOwn(accountMap, sourceAccount)) return response(422, 'Redbark account is not mapped');
    rows.push({
      org_id: orgId,
      account_id: accountMap[sourceAccount],
      date,
      description,
      amount: (amount / 100).toFixed(2),
      imported: true,
      import_hash: `redbark:${JSON.stringify([sourceAccount, id])}`,
    });
  }
  if (!rows.length) return response(200, 'No posted transactions');

  const api = new URL('/rest/v1/', supabaseUrl);
  const accountsUrl = new URL('bank_accounts', api);
  accountsUrl.searchParams.set('org_id', `eq.${orgId}`);
  accountsUrl.searchParams.set('select', 'id,currency');
  const accounts = [...new Set(rows.map(row => row.account_id))];
  if (accounts.some(id => typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id))) {
    return response(503, 'Invalid bank account mapping');
  }
  accountsUrl.searchParams.set('id', `in.(${accounts.join(',')})`);
  accountsUrl.searchParams.set('is_active', 'eq.true');
  const headers = { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` };

  try {
    const lookup = await fetcher(accountsUrl, { headers });
    if (!lookup.ok) return response(503, 'Bank account verification failed');
    const verified = new Set((await lookup.json()).filter((row: { currency: string }) => row.currency === 'AUD').map((row: { id: string }) => row.id));
    if (accounts.some(id => !verified.has(id))) return response(422, 'Mapped account is not an active AUD account in this organisation');

    const transactionsUrl = new URL('transactions?on_conflict=org_id,import_hash', api);
    const inserted = await fetcher(transactionsUrl, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify(rows),
    });
    return inserted.ok ? response(200, 'Accepted') : response(503, 'Transaction import failed');
  } catch {
    return response(503, 'Transaction import unavailable');
  }
}

if (typeof Deno !== 'undefined') {
  Deno.serve(request => {
    let accountMap;
    try {
      accountMap = JSON.parse(Deno.env.get('REDBARK_ACCOUNT_MAP') ?? 'null');
    } catch {
      return response(503, 'Invalid bank account mapping');
    }
    return handleRedbarkWebhook(request, {
      accountMap,
      signingSecret: Deno.env.get('REDBARK_WEBHOOK_SECRET') ?? '',
      orgId: Deno.env.get('REDBARK_ORG_ID') ?? '',
      supabaseUrl: Deno.env.get('SUPABASE_URL') ?? '',
      serviceRoleKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    });
  });
}
