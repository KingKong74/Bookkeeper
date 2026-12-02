import { createHmac } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { handleRedbarkWebhook } from '../../supabase/functions/redbark-webhook/index.ts';

const bankId = 'a7d83865-c73b-42c2-b232-7de6a67925c3';
const config = {
  signingSecret: 'fixture-signing-secret',
  orgId: '6ef01e79-32b4-4eaa-8b4b-cc600d61d426',
  accountMap: { acct_fixture: bankId },
  supabaseUrl: 'https://example.supabase.co',
  serviceRoleKey: 'fixture-key',
};
const transaction = {
  id: 'transaction-1',
  amount: -4550,
  status: 'posted',
  currency: 'aud',
  description: 'Groceries',
  account_public_id: 'acct_fixture',
  local_date: '2026-12-01',
};

function signedRequest(transactions, { age = 0, secret = config.signingSecret } = {}) {
  const body = JSON.stringify({
    object: 'event',
    type: 'transactions.synced',
    data: { new: transactions, updated: [] },
  });
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const digest = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
  return new Request('https://example.supabase.co/functions/v1/redbark-webhook', {
    method: 'POST',
    headers: { 'X-Redbark-Timestamp': timestamp, 'X-Redbark-Signature': `sha256=${digest}` },
    body,
  });
}

describe('Redbark transaction webhook', () => {
  it.each([{ age: 301 }, { secret: 'wrong' }])('rejects stale or invalid signatures', async (options) => {
    const fetcher = vi.fn();
    expect((await handleRedbarkWebhook(signedRequest([transaction], options), config, fetcher)).status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('verifies the bank account and inserts posted AUD rows idempotently', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json([{ id: bankId, currency: 'AUD' }]))
      .mockResolvedValueOnce(new Response(null, { status: 201 }));
    const pending = { ...transaction, id: 'pending', status: 'pending' };
    const result = await handleRedbarkWebhook(signedRequest([transaction, pending]), config, fetcher);
    expect(result.status).toBe(200);
    expect(fetcher.mock.calls[0][0].searchParams.get('org_id')).toBe(`eq.${config.orgId}`);
    const [url, request] = fetcher.mock.calls[1];
    expect(url.searchParams.get('on_conflict')).toBe('org_id,import_hash');
    expect(request.headers.Prefer).toContain('resolution=ignore-duplicates');
    expect(JSON.parse(request.body)).toEqual([{
      org_id: config.orgId,
      account_id: bankId,
      date: '2026-12-01',
      description: 'Groceries',
      amount: '-45.50',
      imported: true,
      import_hash: 'redbark:["acct_fixture","transaction-1"]',
    }]);
  });

  it('rejects an unmapped account before writing any rows', async () => {
    const fetcher = vi.fn();
    const unmapped = { ...transaction, account_public_id: 'acct_other' };
    expect((await handleRedbarkWebhook(signedRequest([transaction, unmapped]), config, fetcher)).status).toBe(422);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('does not acknowledge an unsuccessful import', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(Response.json([{ id: bankId, currency: 'AUD' }]))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    expect((await handleRedbarkWebhook(signedRequest([transaction]), config, fetcher)).status).toBe(503);
  });
});
