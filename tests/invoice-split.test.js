// Combined-invoice payment split harness.  Run:  node tests/invoice-split.test.js
//
// Pulls the REAL functions out of public/index.html by name (no copies) and
// checks: attribution on the Reports tab, line items recorded at generation,
// and line items copied onto the ledger row. Made-up data. No network, no npm.
// Optional argument: another index.html to test instead.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const HTML = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'public', 'index.html'), 'utf8');

function extractFn(name) {
  const m = new RegExp('^(?:async\\s+)?function\\s+' + name + '\\s*\\(', 'm').exec(HTML);
  if (!m) throw new Error('function not found: ' + name);
  const end = HTML.indexOf('\n}\n', m.index);   // top-level functions close at column 0
  return HTML.slice(m.index, end + 2);
}
const varLine = re => { const m = re.exec(HTML); if (!m) throw new Error('not found: ' + re); return m[0]; };

const els = {}, toasts = [];
let sent = null, reply = r => ({ data: [Object.assign({ id: 'new1' }, r)], error: null });
const ctx = {
  console, S: { participants: [], invoiceLedger: [], tx: [] }, VIC_HOLIDAYS: {},
  fmt: n => '$' + (+n).toFixed(2), eid: id => els[id] || null,
  showToast: (m, k) => toasts.push([m, k]), setSync() {}, closeM() {}, ilShowError() {},
  renderInvoices() {}, renderDash() {}, forgetGenInvoice() {}, removePendingInvoice: async () => true,
  ilLedgerHasRef: () => false, _ilHeldFile: null, _ilParticipantId: 'p1', _ilCandidates: [],
  sb2: { from: () => ({
    insert: r => ({ select: async () => { sent = r; return reply(r); } }),
    select: () => ({ eq: async () => ({ data: [{ id: 'new1' }], error: null }) }) }) }
};
ctx.window = ctx;
vm.createContext(ctx);
vm.runInContext([
  varLine(/^var BL_INV_PREFIXES = .*$/m), varLine(/^var BL_CARD_LABELS = .*$/m), varLine(/^var SPLIT_TOLERANCE_CENTS = .*$/m),
  ...['collectNDISReceiptsForParticipant', 'blRefPrefixes', 'attributeReceiptsToLines', 'splitReceiptByLineItems',
      'buildInvoiceRef', 'ndisInvCombinableLines', 'ndisInvIncludedLine', 'ndisInvAddCombinedLines', 'ndisInvLineItems',
      'isMissingColumnError', 'writeTolerant', 'insertTolerant', 'ilStatusLabel', '_saveInvoiceLedgerEntry'].map(extractFn)
].join('\n'), ctx);

const core = { id: 'c', rate_card: 'core_combined', rates: [{ code: '01_011_0107_1_1' }, { code: '04_104_0125_6_1' }] };
const emp = { id: 'e', rate_card: 'employment', management: 'plan', rates: [{ code: '10_016_0102_5_3' }] };
const sil = { id: 's', rate_card: 'sil', rates: [{ code: '01_801_0138_1_1' }] };
const pt = { id: 'p1', name: 'Test Person', budget_lines: [sil, core, emp] };
const items = [
  { code: '01_011_0107_1_1', amount: 100, budget_line_id: 'c' },
  { code: '04_104_0125_6_1', amount: 200, budget_line_id: 'c' },
  { code: '10_016_0102_5_3', amount: 50.5, budget_line_id: 'e' }];
const inv = o => Object.assign({ status: 'paid', participant_id: 'p1', participant_name: 'Test Person', invoice_ref: 'INV-CF-20300101',
  amount: 350.5, payment_amount: 350.5, payment_date: '2030-01-05', budget_line_id: 'c', line_items: items }, o);
function run(rows, lines) {
  ctx.S.invoiceLedger = rows;
  const a = ctx.attributeReceiptsToLines(pt, lines || [sil, core, emp]);
  const sum = l => +(l || []).reduce((s, r) => s + r.amount, 0).toFixed(2);
  return { c: sum(a.byLineId.c), e: sum(a.byLineId.e), s: sum(a.byLineId.s), un: sum(a.unattributed), extra: a.extraShares, raw: a };
}
const pick = r => [r.c, r.e, r.s, r.un, r.extra];
const same = (r, want) => assert.deepStrictEqual(pick(r), want);
let n = 0;
const t = (name, f) => { f(); n++; console.log('  ok  ' + name); };

(async () => {
  t('combined invoice splits by line', () => same(run([inv()]), [300, 50.5, 0, 0, 1]));
  t('support item code decides when no budget line id is stored', () =>
    same(run([inv({ line_items: items.map(i => ({ code: i.code, amount: i.amount })) })]), [300, 50.5, 0, 0, 1]));
  t('all items on one line: the ordinary receipt, untouched', () => {
    const a = run([inv({ amount: 300, payment_amount: 290, line_items: items.slice(0, 2) })]);
    same(a, [290, 0, 0, 0, 0]);
    assert.strictEqual(a.raw.byLineId.c[0].description, 'Invoice INV-CF-20300101 paid');
  });
  t('no line items: whole receipt on its line, as before', () => same(run([inv({ line_items: null })]), [350.5, 0, 0, 0, 0]));
  t('single tracked line: whole receipt, never split', () => same(run([inv()], [core]), [350.5, 0, 0, 0, 0]));
  t('exactly $1 out: split in proportion, sums to the payment', () => {
    const lo = run([inv({ payment_amount: 349.5 })]), hi = run([inv({ payment_amount: 351.5 })]);
    assert.strictEqual(+(lo.c + lo.e).toFixed(2), 349.5); assert.strictEqual(lo.un, 0); assert.strictEqual(lo.e, 50.36);
    assert.strictEqual(+(hi.c + hi.e).toFixed(2), 351.5); assert.strictEqual(hi.un, 0);
  });
  t('$1.01 out: whole receipt Unattributed', () => {
    same(run([inv({ payment_amount: 349.49 })]), [0, 0, 0, 349.49, 0]);
    same(run([inv({ payment_amount: 351.51 })]), [0, 0, 0, 351.51, 0]);
  });
  t('an unknown code: only its share is Unattributed', () =>
    same(run([inv({ line_items: items.slice(0, 2).concat({ code: 'x', amount: 50.5 }) })]), [300, 0, 0, 50.5, 1]));

  t('generation tags rows and records them without headers', () => {
    els['ii-incl-emp'] = { checked: true }; els['ii-incl-emp-bl'] = { value: 'e' };
    ctx._buildInvLines = () => [{ date: '02/01/2030', code: '10_016_0102_5_3', qty: 2, rate: 25.25, amt: 50.5 }];
    const base = [{ header: true, date: 'x', desc: 'h', amt: 0 }, { date: '01/01/2030–14/01/2030', code: '01_011_0107_1_1', qty: 4, rate: 75, amt: 300 }];
    const got = ctx.ndisInvLineItems(core, ctx.ndisInvAddCombinedLines(pt, core, base, '2030-01-01', '2030-01-14', {}));
    assert.deepStrictEqual(JSON.parse(JSON.stringify(got)), [
      { date: '2030-01-01', code: '01_011_0107_1_1', hours: 4, rate: 75, amount: 300, budget_line_id: 'c', date_to: '2030-01-14' },
      { date: '2030-01-02', code: '10_016_0102_5_3', hours: 2, rate: 25.25, amount: 50.5, budget_line_id: 'e' }]);
  });

  const form = pickVal => Object.assign(els, {
    'il-invnum': { value: 'INV-CF-20300101' }, 'il-amount': { value: '350.50' }, 'il-date': { value: '2030-01-02' },
    'il-period-start': { value: '' }, 'il-period-end': { value: '' }, 'il-budget-line-id': { value: 'c' },
    'il-rate-card': { value: 'core_combined' }, 'il-source-pick': { value: pickVal } });
  ctx.S.participants = [pt]; ctx.S.invoiceLedger = []; ctx._ilCandidates = [{ invoice_ref: 'INV-CF-20300101', line_items: items }];
  form('0'); await ctx._saveInvoiceLedgerEntry();
  t('ledger save copies the line items', () => assert.deepStrictEqual(sent.line_items, items));
  form('-1'); await ctx._saveInvoiceLedgerEntry();
  t('hand-typed entry saves with none', () => assert.ok(!('line_items' in sent)));
  form('0'); ctx.S.invoiceLedger = []; toasts.length = 0;
  reply = () => ({ data: null, error: { code: 'PGRST204', message: "Could not find the 'line_items' column of 'invoice_ledger' in the schema cache" } });
  await ctx._saveInvoiceLedgerEntry();
  t('line items that cannot be stored fail the save', () => {
    assert.strictEqual(ctx.S.invoiceLedger.length, 0); assert.match(toasts[0][0], /NOT saved/); });
  console.log(n + ' checks passed');
})().catch(e => { console.error('FAILED:', e); process.exit(1); });
