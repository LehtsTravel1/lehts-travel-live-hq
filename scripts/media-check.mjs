// LEX media checker: no AI, no posting, no sheet writes. Read-only.
// Checks the media in Posting Queue column F (links separated by " | ", in slide order)
// against Publer's published limits for Facebook, Instagram and TikTok.
//
// Usage:
//   node scripts/media-check.mjs                    # reads the sheet (needs GOOGLE_SA_JSON)
//   node scripts/media-check.mjs --rows rows.json   # test mode: [{id, platform, type, media, notes, status}]
//   add --json out.json to also save the results.
// Needs ffprobe on PATH (GitHub's ubuntu runners have it).
// Exit code 1 if any row FAILS.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, statSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : undefined);
const CHECK = new Set(['Waiting for Thel', 'Approved by Thel']);
const MB = 1024 * 1024;
const HOUSE_MAX_VIDEO_MB = 100; // keeps Drive links reliable

// Publer limits (publer.com/help "What post types are supported", updated Jun 30, 2026)
const RULES = {
  facebook: {
    Photo: { kind: 'photo', min: 1, max: 1 },
    Carousel: { kind: 'photo', min: 2, max: 50 },
    Reel: { kind: 'video', minS: 3, maxS: 90, maxMB: 2048, vertical: true },
    Video: { kind: 'video', minS: 1, maxS: 5 * 3600, maxMB: 2048, vertical: false },
  },
  instagram: {
    Photo: { kind: 'photo', min: 1, max: 1, photoMaxMB: 8, minPx: 320, ratio: [0.8, 1.91] },
    Carousel: { kind: 'photo', min: 2, max: 10, photoMaxMB: 8, minPx: 320, ratio: [0.8, 1.91] },
    Reel: { kind: 'video', minS: 3, maxS: 900, maxMB: 1024, vertical: true },
  },
  tiktok: {
    Photo: { kind: 'photo', min: 1, max: 1, jpgOnly: true },
    Carousel: { kind: 'photo', min: 2, max: 10, jpgOnly: true },
    Video: { kind: 'video', minS: 3, maxS: 600, maxMB: 2048, vertical: true, pxRange: [360, 4096] },
  },
};

// Same link normalising the publisher must use: Drive "view" links -> direct download.
export function directUrl(u) {
  const m = u.match(/drive\.google\.com\/file\/d\/([\w-]+)/) || u.match(/drive\.google\.com\/open\?id=([\w-]+)/);
  return m ? `https://drive.google.com/uc?export=download&id=${m[1]}` : u;
}

// JPEG EXIF orientation (phone photos are often stored sideways with a rotate flag)
function exifOrientation(file) {
  const b = readFileSync(file);
  if (b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const marker = b[i + 1], len = b.readUInt16BE(i + 2);
    if (marker === 0xe1 && b.toString('ascii', i + 4, i + 8) === 'Exif') {
      const t = i + 10, le = b.toString('ascii', t, t + 2) === 'II';
      const u16 = (o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o));
      const u32 = (o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
      const ifd = t + u32(t + 4), n = u16(ifd);
      for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; if (u16(e) === 0x0112) return u16(e + 8); }
      return 1;
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return 1;
}

function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { encoding: 'utf8' });
  return JSON.parse(out);
}

async function fetchMedia(url, dir, i) {
  if (url.startsWith('file://') || existsSync(url)) {
    const f = url.replace('file://', '');
    return { file: f, ctype: '' };
  }
  const res = await fetch(directUrl(url), { redirect: 'follow' });
  const ctype = res.headers.get('content-type') || '';
  if (!res.ok) throw new Error(`link returned HTTP ${res.status}`);
  if (ctype.includes('text/html')) throw new Error('link opens a web page, not a file (private Drive file, sign-in or virus-scan page)');
  const f = join(dir, `m${i}`);
  writeFileSync(f, Buffer.from(await res.arrayBuffer()));
  return { file: f, ctype };
}

async function checkRow(row, dir) {
  const res = { id: row.id, platform: row.platform, type: row.type, result: 'PASS', issues: [], warnings: [], media: [] };
  const fail = (m) => res.issues.push(m);
  const warn = (m) => res.warnings.push(m);
  const plat = (row.platform || '').toLowerCase();
  const type = (row.type || '').replace(/\s*\(.*\)/, '').trim(); // "Photo (meme)" -> Photo
  const rule = RULES[plat]?.[type];
  if (!rule) { fail(`no rule for ${row.platform} ${row.type}`); res.result = 'FAIL'; return res; }

  const urls = (row.media || '').split('|').map((s) => s.trim()).filter(Boolean);
  const cover = urls.filter((u) => /^cover:/i.test(u)).map((u) => u.replace(/^cover:\s*/i, ''));
  const items = urls.filter((u) => !/^cover:/i.test(u));
  if (!items.length) fail('no media link in F');
  if (new Set(items).size !== items.length) fail('the same link appears twice in F');

  let n = 0;
  for (const u of items) {
    n++;
    const m = { n, url: u };
    try {
      const { file } = await fetchMedia(u, dir, `${row.id}-${n}`);
      const info = probe(file);
      const v = info.streams.find((s) => s.codec_type === 'video');
      const a = info.streams.find((s) => s.codec_type === 'audio');
      const size = statSync(file).size;
      const dur = parseFloat(info.format.duration || '0');
      const isImage = /image2|png_pipe|jpeg_pipe|webp_pipe|gif/.test(info.format.format_name) || (v && ['mjpeg', 'png', 'webp', 'gif'].includes(v.codec_name) && dur < 0.1);
      // rotation from phone videos
      const rot = Math.abs(parseInt(v?.tags?.rotate || v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation || 0, 10));
      let w = v?.width || 0, h = v?.height || 0;
      if (rot === 90 || rot === 270) [w, h] = [h, w];
      if (isImage && v?.codec_name === 'mjpeg' && [5, 6, 7, 8].includes(exifOrientation(file))) [w, h] = [h, w];
      Object.assign(m, {
        kind: isImage ? 'photo' : 'video', format: isImage ? v?.codec_name : info.format.format_name,
        codec: isImage ? undefined : `${v?.codec_name}/${a?.codec_name || 'no audio'}`,
        w, h, ratio: h ? +(w / h).toFixed(3) : 0, sizeMB: +(size / MB).toFixed(2), seconds: isImage ? undefined : +dur.toFixed(1),
      });
    } catch (e) {
      m.error = e.cause?.code || /fetch failed/.test(e.message) ? `could not reach ${new URL(directUrl(u)).host} (${e.cause?.code || 'network error'})` : e.message;
      fail(`item ${n}: ${e.message}`);
    }
    res.media.push(m);
  }

  const ok = res.media.filter((m) => !m.error);
  const kinds = new Set(ok.map((m) => m.kind));
  if (kinds.size > 1) fail('photos and video mixed in one post (Publer does not support this on FB, IG or TikTok)');

  if (rule.kind === 'photo') {
    if (ok.some((m) => m.kind === 'video')) fail(`${type} row has a video; use Type Reel/Video`);
    if (items.length < rule.min) fail(`${items.length} photo(s); needs at least ${rule.min}`);
    if (items.length > rule.max) fail(`${items.length} photos; ${row.platform} allows ${rule.max} (Publer drops the extras silently)`);
    if (type === 'Carousel' && (items.length < 4 || items.length > 6)) warn(`${items.length} photos; LEX campaign rule is 4–6`);
    for (const m of ok.filter((x) => x.kind === 'photo')) {
      if (rule.photoMaxMB && m.sizeMB > rule.photoMaxMB) fail(`photo ${m.n} is ${m.sizeMB} MB (max ${rule.photoMaxMB} MB)`);
      if (rule.minPx && Math.min(m.w, m.h) < rule.minPx) fail(`photo ${m.n} is ${m.w}×${m.h} (min ${rule.minPx} px)`);
      if (rule.ratio && (m.ratio < rule.ratio[0] - 0.01 || m.ratio > rule.ratio[1] + 0.01)) warn(`photo ${m.n} ratio ${m.ratio} is outside 4:5–1.91:1, Instagram will crop it`);
      if (rule.jpgOnly && m.format !== 'mjpeg') fail(`photo ${m.n} is ${m.format}; TikTok photo posts need JPG`);
    }
    const ratios = new Set(ok.map((m) => m.ratio));
    if (type === 'Carousel' && ratios.size > 1) warn('slides have different shapes; the first slide sets the crop');
  } else {
    const vids = ok.filter((m) => m.kind === 'video');
    if (items.length !== 1) fail(`${items.length} files; a ${type} post takes exactly one video`);
    for (const m of vids) {
      if (!/mp4/.test(m.format)) fail(`video is ${m.format}, not MP4`);
      if (!/^h264\//.test(m.codec)) warn(`video codec ${m.codec}; H.264/AAC recommended`);
      if (m.seconds < rule.minS || m.seconds > rule.maxS) fail(`video is ${m.seconds}s; ${row.platform} ${type} allows ${rule.minS}–${rule.maxS}s`);
      if (m.sizeMB > rule.maxMB) fail(`video is ${m.sizeMB} MB (max ${rule.maxMB} MB)`);
      if (m.sizeMB > HOUSE_MAX_VIDEO_MB) warn(`video is ${m.sizeMB} MB; keep under ${HOUSE_MAX_VIDEO_MB} MB so Drive links stay reliable`);
      if (rule.vertical && Math.abs(m.ratio - 9 / 16) > 0.02) fail(`video is ${m.w}×${m.h} (ratio ${m.ratio}); ${type} needs 9:16`);
      if (rule.vertical && Math.min(m.w, m.h) < 720) warn(`video is ${m.w}×${m.h}; 1080×1920 recommended`);
      if (rule.pxRange && (Math.min(m.w, m.h) < rule.pxRange[0] || Math.max(m.w, m.h) > rule.pxRange[1])) fail(`video ${m.w}×${m.h} outside ${rule.pxRange.join('–')} px`);
    }
    if (!cover.length) warn('no cover image set (Publer will use a frame)');
  }
  const seq = (row.notes || '').match(/video (\d+) of (\d+)/i);
  if (seq && +seq[1] > +seq[2]) fail(`notes say video ${seq[1]} of ${seq[2]}`);

  res.result = res.issues.length ? 'FAIL' : res.warnings.length ? 'WARN' : 'PASS';
  return res;
}

export function mediaLine(r) {
  const ok = r.media.filter((m) => !m.error);
  if (!ok.length) return `MEDIA: check ${r.result}`;
  const vids = ok.filter((m) => m.kind === 'video');
  if (vids.length && vids.length === ok.length) {
    const m = vids[0];
    return `MEDIA: video · ${m.w}×${m.h} · ${m.seconds}s · ${m.sizeMB} MB · ${m.codec} · check ${r.result}`;
  }
  if (vids.length) return `MEDIA: ${ok.length - vids.length} photo(s) + ${vids.length} video · check ${r.result}`;
  const big = Math.max(...ok.map((m) => m.sizeMB));
  return `MEDIA: ${ok.length} photo${ok.length > 1 ? 's' : ''} · ${ok[0].w}×${ok[0].h} · ${ok[0].format === 'mjpeg' ? 'JPG' : ok[0].format} · largest ${big} MB · check ${r.result}`;
}

async function loadRows() {
  const file = opt('--rows');
  if (file) return JSON.parse(readFileSync(file, 'utf8'));
  const { google } = await import('googleapis');
  const auth = new google.auth.GoogleAuth({ credentials: JSON.parse(process.env.GOOGLE_SA_JSON), scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'] });
  const sheets = google.sheets({ version: 'v4', auth });
  const v = (await sheets.spreadsheets.values.get({ spreadsheetId: process.env.SHEET_ID || '17gylKsd7MaJ1LuQcVepxElg-1_7qQthVN7q_QNY0IHg', range: 'Posting Queue!A3:K5000' })).data.values || [];
  return v.map(([id, platform, type, , , media, , status, , , notes]) => ({ id, platform, type, media, status, notes })).filter((r) => CHECK.has(r.status) && r.media);
}

const rows = await loadRows();
const dir = mkdtempSync(join(tmpdir(), 'lexmedia-'));
const results = [];
for (const r of rows) results.push(await checkRow(r, dir));
for (const r of results) {
  console.log(`${r.result.padEnd(4)} ${r.id} ${r.platform} ${r.type}`);
  console.log(`     ${mediaLine(r)}`);
  for (const i of r.issues) console.log(`     ✗ ${i}`);
  for (const w of r.warnings) console.log(`     ! ${w}`);
}
if (opt('--json')) writeFileSync(opt('--json'), JSON.stringify(results.map((r) => ({ ...r, line: mediaLine(r) })), null, 2));
process.exit(results.some((r) => r.result === 'FAIL') ? 1 : 0);
