// LEX fact checker: no AI, no posting, read-only.
// Compares every "Waiting for Thel" / "Approved by Thel" row in the Posting Queue
// against the Manager Brief, and prints problems. Exit code 1 if any problem.
// Env: GOOGLE_SA_JSON (service-account key JSON, with read access to the sheet).
import { google } from 'googleapis';

const SHEET = process.env.SHEET_ID || '17gylKsd7MaJ1LuQcVepxElg-1_7qQthVN7q_QNY0IHg';
const CHECK = new Set(['Waiting for Thel', 'Approved by Thel']);
const EMAIL = 'info@lehtstravel.com';

const auth = new google.auth.GoogleAuth({
  credentials: JSON.parse(process.env.GOOGLE_SA_JSON),
  scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
});
const sheets = google.sheets({ version: 'v4', auth });
const get = async (range) =>
  (await sheets.spreadsheets.values.get({ spreadsheetId: SHEET, range })).data.values || [];

const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const pesos = (s) => [...(s || '').matchAll(/₱\s?([\d,]+(?:\.\d+)?)/g)].map((m) => m[1].replace(/,/g, ''));

const brief = (await get('Manager Brief!A3:J200')).filter((r) => r[0]);
const queue = await get('Posting Queue!A2:K2000');

const problems = [];
for (const r of queue) {
  const [id, platform, , when, caption = '', , tour = '', status = ''] = r;
  if (!CHECK.has(status)) continue;
  const p = (msg) => problems.push(`${id} (${platform}, ${when}): ${msg}`);

  const rows = brief.filter((b) => norm(b[0]) === norm(tour));
  if (!rows.length) { p(`tour "${tour}" not in Manager Brief`); continue; }
  if (!rows.some((b) => /^yes\b/i.test(b[6] || ''))) p('tour is not "Ready to sell"');
  if (rows.some((b) => /do not post/i.test(b[6] || ''))) p('tour is on DO NOT POST hold');

  // every peso amount in the caption must appear in the Brief row (price or notes, e.g. fees)
  const allowed = new Set(rows.flatMap((b) => pesos(`${b[2]} ${b[3]} ${b[7]}`)));
  for (const amt of pesos(caption)) if (!allowed.has(amt)) p(`price ₱${amt} not in Manager Brief`);

  // dates: the Brief date string (e.g. "Jan 13–17, 2027") must be in the caption if a year is mentioned
  if (/20\d\d/.test(caption) && !rows.some((b) => caption.includes(b[1]))) p(`dates don't match Brief (${rows.map((b) => b[1]).join(' / ')})`);

  // contact email rule
  for (const m of caption.matchAll(/[\w.+-]+@[\w.-]+\.\w+/g)) if (m[0].toLowerCase() !== EMAIL) p(`other email ${m[0]}`);

  // no invented scarcity unless the Brief allows it
  if (/(\d+\s*slots?\s*left|last\s*slots?|almost\s*full)/i.test(caption) && !rows.some((b) => /slots?/i.test(b[7] || '') && /may say/i.test(b[7] || '')))
    p('slot / scarcity claim not allowed by Brief');

  if (/twin/i.test(caption) && rows.some((b) => /never twin/i.test(b[7] || ''))) p('says "twin" but Brief says never twin');
}

if (problems.length) {
  console.log(`LEX fact check: ${problems.length} problem(s)\n- ` + problems.join('\n- '));
  process.exit(1);
}
console.log('LEX fact check: all waiting/approved rows match the Manager Brief.');
