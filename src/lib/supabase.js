/**
 * lib/supabase.js
 * ---------------
 * Supabase client singleton. Import this wherever you need DB access.
 *
 * Setup:
 *   1. Copy .env.example to .env.local
 *   2. Fill in your Supabase project URL and anon key
 *      (Dashboard → Settings → API)
 */

import { createClient } from '@supabase/supabase-js';

const supabaseUrl  = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnon = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnon) {
  throw new Error(
    'Missing Supabase env vars. Copy .env.example to .env.local and fill in your project URL and anon key.'
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnon, {
  auth: {
    // Persist session in localStorage so users stay logged in on refresh
    persistSession: true,
    autoRefreshToken: true,
  },
});


// ════════════════════════════════════════════════════════════
// AUTH HELPERS
// ════════════════════════════════════════════════════════════

/**
 * Sign up with email + password.
 * Org creation, default categories and rules are handled automatically
 * by the on_auth_user_created database trigger — no manual RPC needed.
 */
export async function signUp(email, password, displayName) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // Pass the display name as metadata so the trigger can use it
      data: { display_name: displayName || '' },
    },
  });
  if (error) throw error;
  return { user: data.user };
}

/** Sign in with email + password */
export async function signIn(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

/** Sign out */
export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/** Get the current session (null if not logged in) */
/** Fetch all rows from a query builder, auto-paginating past Supabase's 1000-row default limit */
async function fetchAll(queryFn, page = 1000) {
  let all = [], offset = 0;
  while (true) {
    const { data, error } = await queryFn(offset, offset + page - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    all = all.concat(data);
    if (data.length < page) break;
    offset += page;
  }
  return all;
}


export async function getSession() {
  const { data } = await supabase.auth.getSession();
  return data.session;
}


// ════════════════════════════════════════════════════════════
// ORGANISATION HELPERS
// ════════════════════════════════════════════════════════════

/** Fetch all organisations the current user belongs to */
export async function getMyOrgs() {
  const { data, error } = await supabase
    .from('memberships')
    .select('role, organisations(*)')
    .order('created_at', { ascending: true });
  if (error) throw error;
  return data.map(m => ({ ...m.organisations, role: m.role }));
}

/** Invite another user to an org by email (creates a pending membership) */
export async function inviteToOrg(orgId, email, role = 'member') {
  // Look up user by email via a secure RPC (avoids exposing auth.users)
  const { data, error } = await supabase.rpc('invite_user_to_org', {
    p_org_id: orgId,
    p_email:  email,
    p_role:   role,
  });
  if (error) throw error;
  return data;
}


// ════════════════════════════════════════════════════════════
// TRANSACTIONS
// ════════════════════════════════════════════════════════════

/** Fetch transactions for an org within a date range */
export async function getTransactions(orgId, from, to) {
  const PAGE = 1000;
  let all = [];
  let offset = 0;
  let usePendingFilter = true;
  while (true) {
    let q = supabase
      .from('transactions')
      .select(`
        *,
        accounts ( id, label, colour, type, account_group ),
        payees      ( id, name, colour )
      `)
      .eq('org_id', orgId)
      .gte('date', from)
      .lte('date', to)
      .order('date', { ascending: false })
      .range(offset, offset + PAGE - 1);
    if (usePendingFilter) q = q.eq('pending_import', false);
    const { data, error } = await q;
    if (error) {
      // Graceful fallback if pending_import column doesn't exist yet
      if (usePendingFilter && (error.code === 'PGRST204' || error.code === '42703' || error.message?.includes('pending_import'))) {
        usePendingFilter = false;
        continue;
      }
      throw error;
    }
    if (!data || data.length === 0) break;
    all = all.concat(data);
    if (data.length < PAGE) break;
    offset += PAGE;
  }
  return all;
}

/** Insert a single transaction */
export async function createTransaction(orgId, txn) {
  const { data, error } = await supabase
    .from('transactions')
    .insert({ org_id: orgId, ...txn })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Update a transaction */
export async function updateTransaction(id, updates) {
  const { data, error } = await supabase
    .from('transactions')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Delete a transaction */
export async function deleteTransaction(id) {
  const { error } = await supabase
    .from('transactions')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

/**
 * Bulk insert imported transactions.
 * Uses import_hash to skip exact duplicates.
 * Returns { inserted, skipped } counts.
 */
export async function bulkImportTransactions(orgId, transactions) {
  // Build hashes with occurrence index so legitimate duplicate-looking transactions
  // (e.g. WOOLWORTHS -$4.27 three times on the same day) are kept distinct.
  // Hash format: date|description|amount|N  (N = 0-based occurrence count per hash)
  const hashOccurrence = {};
  const withHash = transactions.map(t => {
    const baseHash = `${t.date}|${(t.desc||t.description||'')}|${(t.amt??t.amount)}`;
    const n = hashOccurrence[baseHash] ?? 0;
    hashOccurrence[baseHash] = n + 1;
    const import_hash = n === 0 ? baseHash : `${baseHash}|${n}`;
    return {
      org_id:       orgId,
      date:         t.date,
      description:  t.desc || t.description,
      amount:       t.amt  ?? t.amount,
      note:         t.note || null,
      imported:     true,
      account_id:   t.account_id   || null,
      category_id:  t.category_id  || t.cat || null,
      payee_id:     t.payee_id     || null,
      import_hash,
    };
  });

  // Fetch ALL existing hashes for this org (one lightweight query, no URL length issues).
  // IN() with long hashes causes 400 Bad Request when the URL exceeds ~8KB.
  // A full org scan returning only 3 columns is fast even for 10k transactions.
  const { data: existing = [] } = await supabase
    .from('transactions')
    .select('id, import_hash, account_id')
    .eq('org_id', orgId)
    .not('import_hash', 'is', null);

  const existingByHash = Object.fromEntries((existing).map(e => [e.import_hash, e]));

  const toInsert  = [];
  const toUpdate  = [];
  let skipped = 0;

  for (const t of withHash) {
    const ex = existingByHash[t.import_hash];
    if (!ex) {
      toInsert.push(t);
    } else if (t.account_id && !ex.account_id) {
      toUpdate.push({ id: ex.id, account_id: t.account_id });
    } else {
      skipped++;
    }
  }

  // Insert in chunks of 200 (Supabase recommends ≤500 rows per insert)
  const INSERT_CHUNK = 200;
  for (let i = 0; i < toInsert.length; i += INSERT_CHUNK) {
    const chunk = toInsert.slice(i, i + INSERT_CHUNK);
    // Plain insert — dedup is handled client-side above.
    // If migration 008 has been run, the DB unique constraint acts as a
    // belt-and-braces safety net; if not, client-side dedup is sufficient.
    const { error } = await supabase.from('transactions').insert(chunk);
    if (error) throw error;
  }

  // Batch update account_id in parallel chunks of 50
  if (toUpdate.length > 0) {
    const chunks = [];
    for (let i = 0; i < toUpdate.length; i += 50) chunks.push(toUpdate.slice(i, i + 50));
    await Promise.all(
      chunks.flatMap(chunk =>
        chunk.map(u => supabase.from('transactions').update({ account_id: u.account_id }).eq('id', u.id))
      )
    );
  }

  return { inserted: toInsert.length, linked: toUpdate.length, skipped };
}


// ════════════════════════════════════════════════════════════
// CATEGORIES
// ════════════════════════════════════════════════════════════

export async function getCategories(orgId) {
  const { data, error } = await supabase
    .from('accounts')
    .select('*')
    .eq('org_id', orgId)
    .order('sort_order');
  if (error) throw error;
  return data;
}

export async function createCategory(orgId, cat) {
  const { data, error } = await supabase
    .from('accounts')
    .insert({ org_id: orgId, ...cat })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateCategory(id, updates) {
  const { data, error } = await supabase
    .from('accounts')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteCategory(id) {
  const { error } = await supabase.from('accounts').delete().eq('id', id);
  if (error) throw error;
}

/** Deactivate a category instead of deleting — preserves transaction history */
export async function deactivateCategory(id) {
  const { data, error } = await supabase
    .from('accounts')
    .update({ is_active: false })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Reactivate a previously deactivated category */
export async function reactivateCategory(id) {
  const { data, error } = await supabase
    .from('accounts')
    .update({ is_active: true })
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}


// ════════════════════════════════════════════════════════════
// PAYEES
// ════════════════════════════════════════════════════════════

export async function getPayees(orgId) {
  const { data, error } = await supabase
    .from('payees')
    .select('*')
    .eq('org_id', orgId)
    .order('name');
  if (error) throw error;
  return data;
}

/** Upsert a payee by name (create if not exists, return existing if it does) */
export async function upsertPayee(orgId, name, colour) {
  const { data, error } = await supabase
    .from('payees')
    .upsert({ org_id: orgId, name, colour }, { onConflict: 'org_id,name' })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deletePayee(id) {
  const { error } = await supabase.from('payees').delete().eq('id', id);
  if (error) throw error;
}


// ════════════════════════════════════════════════════════════
// AUTO-CAT RULES
// ════════════════════════════════════════════════════════════

export async function getRules(orgId) {
  const { data, error } = await supabase
    .from('auto_cat_rules')
    .select('*, accounts(id, label, colour)')
    .eq('org_id', orgId)
    .order('sort_order');
  if (error) throw error;
  return data;
}

export async function createRule(orgId, rule) {
  const { data, error } = await supabase
    .from('auto_cat_rules')
    .insert({ org_id: orgId, ...rule })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateRule(id, updates) {
  const { data, error } = await supabase
    .from('auto_cat_rules')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteRule(id) {
  const { error } = await supabase.from('auto_cat_rules').delete().eq('id', id);
  if (error) throw error;
}


// ════════════════════════════════════════════════════════════
// BUDGETS
// ════════════════════════════════════════════════════════════

export async function getBudgets(orgId, fyStart) {
  const { data, error } = await supabase
    .from('budgets')
    .select('*, accounts(id, label, colour, type)')
    .eq('org_id', orgId)
    .eq('fy_start', fyStart);
  if (error) throw error;
  return data;
}

/**
 * Upsert a budget row (insert or update). amount/frequency are what the user entered;
 * monthlyAmount is its monthly equivalent. If the database predates migration 030 (no
 * frequency column), the row is saved with the monthly equivalent only.
 */
export async function upsertBudget(orgId, categoryId, fyStart, monthlyAmount, amount = monthlyAmount, frequency = 'monthly') {
  const base = { org_id: orgId, category_id: categoryId, fy_start: fyStart, monthly_amount: monthlyAmount };
  const save = row => supabase.from('budgets')
    .upsert(row, { onConflict: 'org_id,category_id,fy_start' }).select().single();
  let { data, error } = await save({ ...base, amount, frequency });
  if (error && (error.code === 'PGRST204' || /frequency|amount/.test(error.message || ''))) {
    ({ data, error } = await save(base));
  }
  if (error) throw error;
  return data;
}


// ════════════════════════════════════════════════════════════
// JOURNALS
// ════════════════════════════════════════════════════════════

export async function getJournals(orgId) {
  // Fetch journal_entries and journal_lines SEPARATELY to avoid nested 1000-row limit.
  // When using select('*, journal_lines(*)'), PostgREST applies the row limit to
  // the nested relation independently, silently truncating lines after 1000.

  // Step 1: fetch ALL journal entry headers
  const PAGE = 1000;
  let entries = [];
  let offset = 0;
  while (true) {
    const { data, error } = await supabase
      .from('journal_entries')
      .select('*')
      .eq('org_id', orgId)
      .order('date', { ascending: false })
      .range(offset, offset + PAGE - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    entries = entries.concat(data);
    if (data.length < PAGE) break;
    offset += PAGE;
  }
  if (entries.length === 0) return [];

  // Step 2: fetch ALL journal lines in batches by journal_entry_id
  // Split into chunks of 200 IDs to avoid URL length limits on the IN clause
  const entryIds = entries.map(e => e.id);
  const CHUNK = 200;
  let lines = [];
  for (let i = 0; i < entryIds.length; i += CHUNK) {
    const chunk = entryIds.slice(i, i + CHUNK);
    let lineOffset = 0;
    while (true) {
      const { data, error } = await supabase
        .from('journal_lines')
        .select('*')
        .in('journal_entry_id', chunk)
        .range(lineOffset, lineOffset + PAGE - 1);
      if (error) throw error;
      if (!data || data.length === 0) break;
      lines = lines.concat(data);
      if (data.length < PAGE) break;
      lineOffset += PAGE;
    }
  }

  // Step 3: join lines back onto entries
  const linesByEntry = {};
  lines.forEach(l => {
    if (!linesByEntry[l.journal_entry_id]) linesByEntry[l.journal_entry_id] = [];
    linesByEntry[l.journal_entry_id].push(l);
  });

  return entries.map(e => ({ ...e, journal_lines: linesByEntry[e.id] || [] }));
}

/** Create a journal entry with all its lines in one transaction */
export async function createJournalEntry(orgId, { date, description, ref, account_id, lines }) {
  // Insert the header
  const header = { org_id: orgId, date, description };
  if (ref)        header.ref        = ref;
  if (account_id) header.account_id = account_id;

  const { data: entry, error: entryError } = await supabase
    .from('journal_entries')
    .insert(header)
    .select()
    .single();
  if (entryError) throw entryError;

  // Insert the lines — accepts both {ac,dr,cr} and {account_name,debit,credit}
  const linesWithId = (lines||[]).map((l, i) => ({
    journal_entry_id: entry.id,
    account_name:     l.ac ?? l.account_name ?? '',
    debit:            parseFloat(l.dr ?? l.debit)  || 0,
    credit:           parseFloat(l.cr ?? l.credit) || 0,
    sort_order:       l.sort_order ?? i,
  }));

  if (linesWithId.length > 0) {
    const { error: linesError } = await supabase
      .from('journal_lines')
      .insert(linesWithId);
    if (linesError) throw linesError;
  }

  return entry;
}


// ════════════════════════════════════════════════════════════
// TAX PROFILE
// ════════════════════════════════════════════════════════════


export async function updateJournalEntry(id, updates, lines = null) {
  const { data: entry, error } = await supabase
    .from('journal_entries')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;

  if (lines !== null) {
    // Replace all lines
    await supabase.from('journal_lines').delete().eq('journal_entry_id', id);
    if (lines.length > 0) {
      const { error: lErr } = await supabase.from('journal_lines').insert(
        lines.map((l, i) => ({ journal_entry_id: id, ...l, sort_order: i }))
      );
      if (lErr) throw lErr;
    }
  }
  return entry;
}

export async function getTaxProfile(orgId, fyStart) {
  const { data, error } = await supabase
    .from('tax_profiles')
    .select('*')
    .eq('org_id', orgId)
    .eq('fy_start', fyStart)
    .maybeSingle();   // returns null if not found (no error)
  if (error) throw error;
  return data;
}

export async function upsertTaxProfile(orgId, fyStart, profile) {
  const { data, error } = await supabase
    .from('tax_profiles')
    .upsert(
      { org_id: orgId, fy_start: fyStart, ...profile },
      { onConflict: 'org_id,fy_start' }
    )
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Fetch Australian tax reference data for a given FY */
export async function getTaxReferenceData(fyStart) {
  const [brackets, offsets, medicare, help] = await Promise.all([
    supabase.from('tax_brackets').select('*').eq('fy_start', fyStart).order('min_income'),
    supabase.from('tax_offsets').select('*').eq('fy_start', fyStart),
    supabase.from('medicare_levy_config').select('*').eq('fy_start', fyStart).maybeSingle(),
    supabase.from('help_repayment_rates').select('*').eq('fy_start', fyStart).order('min_income'),
  ]);

  // Tax reference data is optional — fall back to FY2024 if current FY not in DB yet
  if (!brackets.data?.length) {
    return getTaxReferenceData(2024);
  }

  return {
    brackets:  brackets.data  || [],
    offsets:   offsets.data   || [],
    medicare:  medicare.data  || null,
    helpRates: help.data      || [],
  };
}


// ════════════════════════════════════════════════════════════
// BANK ACCOUNTS
// ════════════════════════════════════════════════════════════

export async function getBankAccounts(orgId) {
  const { data, error } = await supabase
    .from('bank_accounts')
    .select('*')
    .eq('org_id', orgId)
    .order('sort_order');
  if (error) throw error;
  return data;
}

export async function createBankAccount(orgId, account) {
  const { data, error } = await supabase
    .from('bank_accounts')
    .insert({ org_id: orgId, ...account })
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function updateBankAccount(id, updates) {
  const { data, error } = await supabase
    .from('bank_accounts')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

export async function deleteBankAccount(id) {
  // First unlink all transactions from this account
  await supabase
    .from('transactions')
    .update({ account_id: null })
    .eq('account_id', id);
  // Then hard delete the account
  const { error } = await supabase
    .from('bank_accounts')
    .delete()
    .eq('id', id);
  if (error) throw error;
}

// ── Transaction file attachments ──────────────────────────────────────────────
export async function getTransactionFiles(txnId) {
  const { data, error } = await supabase
    .from('transaction_files')
    .select('*')
    .eq('transaction_id', txnId)
    .order('created_at');
  if (error) throw error;
  return data || [];
}

export async function uploadTransactionFile(orgId, txnId, file, userId) {
  const ext  = file.name.split('.').pop();
  const path = `${orgId}/${txnId}/${Date.now()}-${file.name}`;

  const { error: upErr } = await supabase.storage
    .from('transaction-files')
    .upload(path, file, { contentType: file.type });
  if (upErr) throw upErr;

  const { data, error } = await supabase
    .from('transaction_files')
    .insert({
      org_id: orgId, transaction_id: txnId,
      filename: file.name, storage_path: path,
      mime_type: file.type, size_bytes: file.size,
      uploaded_by: userId,
    })
    .select().single();
  if (error) throw error;
  return data;
}

export async function deleteTransactionFile(fileId, storagePath) {
  await supabase.storage.from('transaction-files').remove([storagePath]);
  const { error } = await supabase.from('transaction_files').delete().eq('id', fileId);
  if (error) throw error;
}

export async function getFileUrl(storagePath) {
  const { data } = await supabase.storage
    .from('transaction-files')
    .createSignedUrl(storagePath, 3600); // 1hr expiry
  return data?.signedUrl;
}

// ════════════════════════════════════════════════════════════
// DOUBLE-ENTRY POSTING ENGINE
// ════════════════════════════════════════════════════════════

// buildJournalLines is a pure function — imported from helpers to keep supabase.js DB-only
import { buildJournalLines } from '../utils/helpers.js';
export { buildJournalLines };

/**
 * getOrCreateDailyLedger(orgId)
 * --------------------------------
 * Returns the single "General Ledger — Auto Allocations" journal entry
 * for this org, creating it if it doesn't exist yet.
 * ALL auto-posted category journal lines go into this one entry as a running ledger.
 */
async function getOrCreateDailyLedger(orgId) {
  // Use array (not .single()) so zero-row result doesn't throw
  const { data: rows } = await supabase
    .from('journal_entries')
    .select('id, source')
    .eq('org_id', orgId)
    .eq('source', 'auto_category')
    .order('created_at', { ascending: true });

  if (rows?.length >= 1) {
    // If somehow duplicates exist, merge by moving all lines to the oldest entry
    if (rows.length > 1) {
      const keeper = rows[0];
      const dupeIds = rows.slice(1).map(r => r.id);
      // Move lines from duplicates to the keeper
      for (const dupeId of dupeIds) {
        await supabase
          .from('journal_lines')
          .update({ journal_entry_id: keeper.id })
          .eq('journal_entry_id', dupeId);
        await supabase.from('journal_entries').delete().eq('id', dupeId);
      }
    }
    return rows[0];
  }

  // Create the single master ledger
  const { data: created, error } = await supabase
    .from('journal_entries')
    .insert({
      org_id:      orgId,
      date:        new Date().toISOString().slice(0, 10),
      description: 'General Ledger — Auto Allocations',
      source:      'auto_category',
    })
    .select()
    .single();
  if (error) throw error;
  return created;
}

/**
 * postCategoryJournal(orgId, txn, category, bankAccount)
 * -------------------------------------------------------
 * Appends two balanced DR/CR lines to the single "General Ledger" journal.
 * All auto-category allocations share one journal entry — lines are appended
 * or removed as categories change. Never creates separate per-transaction entries.
 *
 * If category is null → removes existing lines for this transaction.
 */
export async function postCategoryJournal(orgId, txn, category, bankAccount) {
  // Always use the single master ledger journal
  const ledger = await getOrCreateDailyLedger(orgId);

  if (!category) {
    // UNALLOCATING: fetch existing lines for this txn, then add reversal lines (is_reversal=true)
    // so the GL shows the original + reversal (net zero). Do NOT delete the original lines.
    const { data: existingLines } = await supabase
      .from('journal_lines')
      .select('*')
      .eq('journal_entry_id', ledger.id)
      .eq('transaction_id', txn.id)
      .eq('is_reversal', false);  // only reverse originals, not existing reversals

    if (existingLines?.length > 0) {
      const reversalLines = existingLines.map((l, i) => ({
        journal_entry_id: ledger.id,
        account_name:     l.account_name,
        debit:            parseFloat(l.credit) || 0,   // flip DR↔CR
        credit:           parseFloat(l.debit)  || 0,
        category_id:      l.category_id,
        bank_account_id:  l.bank_account_id,
        transaction_id:   txn.id,
        sort_order:       (l.sort_order ?? 0) + 1000, // place after originals
        is_reversal:      true,
      }));
      await supabase.from('journal_lines').insert(reversalLines);
    }
    await supabase.from('transactions').update({ journal_entry_id: null }).eq('id', txn.id);
    return null;
  }

  // RE-CATEGORISING or new: remove old lines (original + any reversals) then add fresh lines
  if (txn.journal_entry_id || txn.id) {
    await supabase
      .from('journal_lines')
      .delete()
      .eq('journal_entry_id', ledger.id)
      .eq('transaction_id', txn.id);
  }

  const lines = buildJournalLines(txn, category, bankAccount);

  // Get current max sort_order in this ledger
  const { data: existingLines } = await supabase
    .from('journal_lines')
    .select('sort_order')
    .eq('journal_entry_id', ledger.id)
    .order('sort_order', { ascending: false })
    .limit(1);
  const nextSort = ((existingLines?.[0]?.sort_order ?? -1) + 1);

  // Append new lines with transaction_id reference
  const { error: linesErr } = await supabase
    .from('journal_lines')
    .insert(lines.map((l, i) => ({
      ...l,
      journal_entry_id: ledger.id,
      transaction_id:   txn.id,
      sort_order:       nextSort + i,
    })));
  if (linesErr) throw linesErr;

  // Update master journal date to latest transaction date
  const txnDate = txn.date ?? txn.date;
  if (txnDate) {
    await supabase.from('journal_entries')
      .update({ date: txnDate, updated_at: new Date().toISOString() })
      .eq('id', ledger.id);
  }

  // Link transaction to the master journal
  await supabase.from('transactions').update({ journal_entry_id: ledger.id }).eq('id', txn.id);

  return { ...ledger, lines };
}

/**
 * createReversalForCategory(orgId, categoryId)
 * Creates a reversal journal entry for all lines in the master ledger
 * that reference the given category_id (used when deactivating an account).
 */
export async function createReversalForCategory(orgId, categoryId) {
  // Use the single master ledger — add reversal lines there, no separate entry
  const ledger = await getOrCreateDailyLedger(orgId);
  if (!ledger) return null;

  // Fetch all non-reversal lines for this category
  const { data: lines } = await supabase
    .from('journal_lines')
    .select('*')
    .eq('journal_entry_id', ledger.id)
    .eq('category_id', categoryId)
    .eq('is_reversal', false);

  if (!lines?.length) return null;

  // "reversalEntry" is now just the master ledger itself
  const reversalEntry = ledger;

  // For a full double-entry reversal we also need the bank-side lines
  // that were originally paired with this category's lines.
  // Fetch ALL lines for this transaction_id to get the paired bank lines.
  const txnIds = [...new Set(lines.map(l=>l.transaction_id).filter(Boolean))];
  let bankLines = [];
  if (txnIds.length > 0) {
    const { data: paired } = await supabase
      .from('journal_lines')
      .select('*')
      .eq('journal_entry_id', ledger.id)
      .in('transaction_id', txnIds);
    // Include bank-side lines not already in `lines`
    const lineIds = new Set(lines.map(l=>l.id));
    bankLines = (paired||[]).filter(l=>!lineIds.has(l.id)&&l.bank_account_id);
  }

  const allOriginalLines = [...lines, ...bankLines];
  const reversalLines = allOriginalLines.map((l, i) => ({
    journal_entry_id: ledger.id,           // SAME master ledger
    account_name:     l.account_name,
    debit:            parseFloat(l.credit) || 0,   // flip DR↔CR
    credit:           parseFloat(l.debit)  || 0,
    category_id:      l.category_id,
    bank_account_id:  l.bank_account_id,
    transaction_id:   l.transaction_id,
    sort_order:       (l.sort_order ?? 0) + 1000,
    is_reversal:      true,
  }));
  await supabase.from('journal_lines').insert(reversalLines);
  // Keep original lines — reversal lines create net zero. No deletion needed.

  return reversalEntry;
}

/**
 * voidAutoJournal — no-op in the single-ledger model.
 * Lines are removed from the master ledger via postCategoryJournal(null).
 */
export async function voidAutoJournal(journalEntryId) {
  // No-op: single ledger is never deleted, lines are removed individually
  return;
}

/**
 * batchPostJournals(orgId, transactions, catMap, accountMap)
 * ----------------------------------------------------------
 * Post journals for multiple transactions at once (used on import).
 * Skips transactions that already have a journal_entry_id.
 * Returns { posted, skipped } counts.
 */
export async function batchPostJournals(orgId, transactions, catMap, accountMap) {
  let posted = 0, skipped = 0;

  for (const txn of transactions) {
    if (txn.journal_entry_id) { skipped++; continue; }
    if (!txn.cat && !txn.category_id) { skipped++; continue; }

    const catId   = txn.cat ?? txn.category_id;
    const cat     = catMap[catId];
    const acct    = accountMap[txn.account_id] ?? null;

    if (!cat) { skipped++; continue; }

    try {
      await postCategoryJournal(orgId, txn, cat, acct);
      posted++;
    } catch(e) {
      console.error(`Journal post failed for txn ${txn.id}:`, e.message);
      skipped++;
    }
  }

  return { posted, skipped };
}

/**
 * getJournalLinesForReports(orgId, dateFrom, dateTo)
 * ---------------------------------------------------
 * Fetch all journal lines in a date range, joined to their entries.
 * Used by reports that read from the double-entry ledger.
 */
export async function getJournalLinesForReports(orgId, dateFrom, dateTo) {
  const { data, error } = await supabase
    .from('journal_lines')
    .select(`
      id, account_name, debit, credit, sort_order,
      category_id, bank_account_id,
      journal_entries!inner (
        id, date, description, source, transaction_id,
        org_id
      )
    `)
    .eq('journal_entries.org_id', orgId)
    .gte('journal_entries.date', dateFrom)
    .lte('journal_entries.date', dateTo)
    .order('journal_entries.date', { ascending: true });

  if (error) throw error;
  return data ?? [];
}

// ════════════════════════════════════════════════════════════
// MERCHANT HINTS
// ════════════════════════════════════════════════════════════

/** Fetch all merchant hints for this org (global + org-specific overrides) */
export async function getMerchantHints(orgId) {
  const { data, error } = await supabase
    .from('merchant_hints')
    .select('id, org_id, keyword, hint, cat_type, is_active')
    .or(`org_id.is.null,org_id.eq.${orgId}`)
    .eq('is_active', true)
    .order('keyword');
  if (error) throw error;
  return data ?? [];
}

/** Upsert an org-level merchant hint (add or override a global one) */
export async function upsertMerchantHint(orgId, keyword, hint, catType = 'expense') {
  const { data, error } = await supabase
    .from('merchant_hints')
    .upsert(
      { org_id: orgId, keyword: keyword.toLowerCase().trim(), hint, cat_type: catType, is_active: true },
      { onConflict: 'org_id,keyword' }
    )
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Disable a merchant hint (soft-delete) */
export async function disableMerchantHint(id) {
  const { error } = await supabase
    .from('merchant_hints')
    .update({ is_active: false })
    .eq('id', id);
  if (error) throw error;
}

// ════════════════════════════════════════════════════════════
// ORG SETTINGS
// ════════════════════════════════════════════════════════════

/** Get org settings object */
export async function getOrgSettings(orgId) {
  const { data, error } = await supabase
    .from('organisations')
    .select('settings')
    .eq('id', orgId)
    .single();
  if (error) throw error;
  return data?.settings ?? {};
}

/** Update a single organisation setting without replacing other keys. */
export async function updateOrgSetting(orgId, key, value) {
  return changeOrgSetting(orgId, key, () => value);
}

/** Apply a record change to the latest settings without overwriting a concurrent save. */
export async function changeOrgSetting(orgId, key, change) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const { data, error } = await supabase.from('organisations').select('settings').eq('id', orgId).single();
    if (error) throw error;
    const settings = { ...data.settings, [key]: change(data.settings?.[key], data.settings) };
    const query = supabase.from('organisations').update({ settings }).eq('id', orgId);
    const { data: updated, error: updateError } = await (data.settings == null
      ? query.is('settings', null)
      : query.eq('settings', JSON.stringify(data.settings))).select('settings').maybeSingle();
    if (updateError) throw updateError;
    if (updated) return updated.settings;
  }
  throw new Error('Settings changed while saving. Please try again.');
}

// ════════════════════════════════════════════════════════════
// PENDING SUGGESTIONS
// ════════════════════════════════════════════════════════════

/** Save merchant intelligence suggestions to DB after import */
export async function savePendingSuggestions(orgId, suggestions) {
  if (!suggestions.length) return;
  // suggestions: [{ txnId, sugCat, sugPayee, confidence, reason }]
  const rows = suggestions
    .filter(s => s.fromIntel && s.sugCat)
    .map(s => ({
      org_id:           orgId,
      transaction_id:   s.txnId,
      suggested_cat_id: s.sugCat,
      suggested_payee:  s.sugPayee || null,
      confidence:       (s.confidence || 'medium').toLowerCase(),
      reason:           s.reason || null,
      source:           'merchant_intel',
    }));
  if (!rows.length) return;
  const { error } = await supabase
    .from('pending_suggestions')
    .upsert(rows, { onConflict: 'org_id,transaction_id' });
  if (error) console.warn('savePendingSuggestions failed:', error.message);
}

/** Load all pending suggestions for this org */
export async function getPendingSuggestions(orgId) {
  const { data, error } = await supabase
    .from('pending_suggestions')
    .select('*, accounts(id, label, colour, type)')
    .eq('org_id', orgId);
  if (error) throw error;
  return data ?? [];
}

/** Dismiss (delete) a pending suggestion after user approves or rejects */
export async function dismissPendingSuggestion(transactionId, orgId) {
  await supabase
    .from('pending_suggestions')
    .delete()
    .eq('transaction_id', transactionId)
    .eq('org_id', orgId);
}

// ════════════════════════════════════════════════════════════
// MASTER COA
// ════════════════════════════════════════════════════════════

/** Fetch the full master COA reference list */
export async function getMasterCOA() {
  const { data, error } = await supabase
    .from('master_coa')
    .select('*')
    .order('code');
  if (error) throw error;
  return data ?? [];
}

/** Create a category with code + optional parent */
export async function createCategoryWithCode(orgId, payload) {
  const { data, error } = await supabase
    .from('accounts')
    .insert({
      org_id:        orgId,
      label:         payload.label,
      type:          payload.type,
      account_group: payload.account_group || payload.group_name || payload.label,
      colour:        payload.colour || '#888780',
      sort_order:    payload.sort_order ?? 0,
      code:          payload.code   || null,
      parent_id:     payload.parent_id || null,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Update a category (including code / parent_id / is_active) */
export async function updateCategoryFull(id, updates) {
  const { data, error } = await supabase
    .from('accounts')
    .update(updates)
    .eq('id', id)
    .select()
    .single();
  if (error) throw error;
  return data;
}

/** Bulk delete categories by id array */
export async function bulkDeleteCategories(ids) {
  if (!ids.length) return;
  const { error } = await supabase
    .from('accounts')
    .delete()
    .in('id', ids);
  if (error) throw error;
}

/** Add accounts from master COA to org — import a set of master_coa codes */
export async function importFromMasterCOA(orgId, masterRows) {
  const toInsert = masterRows.map((m, i) => ({
    org_id:        orgId,
    label:         m.label,
    type:          m.type,
    account_group: m.group_name,
    colour:        '#888780',
    sort_order:    parseInt(m.code) || i,
    code:          m.code,
    parent_id:     null,
  }));
  const { data, error } = await supabase
    .from('accounts')
    .insert(toInsert)
    .select();
  if (error) throw error;
  return data ?? [];
}

/** Seed default accounts — replaceAll=true clears existing org categories first */
export async function seedCategoriesForOrg(orgId, template, replaceAll = false) {
  if (replaceAll) {
    await supabase.from('accounts').delete().eq('org_id', orgId);
  }
  const rows = template.map((t, i) => ({
    org_id:        orgId,
    label:         t.label,
    type:          t.type,
    account_group: t.group || t.group_name || t.account_group || t.label,
    colour:        t.colour || '#888780',
    sort_order:    t.sort_order ?? parseInt(t.code) ?? i,
    code:          t.code || null,
    parent_id:     null,
  }));
  const { data, error } = await supabase.from('accounts').insert(rows).select();
  if (error) throw error;
  return data ?? [];
}
