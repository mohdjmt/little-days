// Little Days API — Cloudflare Worker
// ------------------------------------------------------------
// What it does
//   • Lets in only the usernames you list (no passwords).
//   • Loads and saves each account's data as users/<username>.json
//     in your PRIVATE GitHub data repository.
//   • Runs the "Coach": answers questions with Claude and saves
//     facts the parent shares into the baby's record.
//
// Settings (Cloudflare → your worker → Settings → Variables and Secrets)
//   USERS              text    Usernames allowed in, separated by commas, e.g.  Gozeee, Layla-mum
//   DATA_REPO          text    owner/repo of the PRIVATE data repository, e.g.  mohdjmt/little-days-data
//   ALLOWED_ORIGIN     text    Where the app lives:  https://mohdjmt.github.io
//   GITHUB_TOKEN       secret  Fine-grained token with Contents: read & write on the data repo only
//   Coach AI — add ONE of these keys (if both are set, OpenAI is used):
//   OPENAI_API_KEY     secret  Your key from platform.openai.com  (GPT)
//   OPENAI_MODEL       text    (optional) default gpt-6.2-sol
//   ANTHROPIC_API_KEY  secret  Your key from console.anthropic.com (Claude)
//   MODEL              text    (optional) Claude model, default claude-sonnet-5-5
//   Free stand-in with no key: add a Workers AI binding named AI (Settings → Bindings).
//   It is used only when neither key above is set.
//   WORKERS_AI_MODEL   text    (optional) default @cf/meta/llama-3.3-70b-instruct-fp8-fast
// ------------------------------------------------------------

const MAX_BODY = 600000;
const GH = 'https://api.github.com';
const RECORD_TYPES = ['weight', 'length', 'head', 'temperature', 'symptom', 'medicine', 'vaccine', 'doctor_visit', 'sleep', 'feeding', 'milestone', 'note'];

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin') || '';
    const allowed = String(env.ALLOWED_ORIGIN || 'https://mohdjmt.github.io').split(',').map((s) => s.trim()).filter(Boolean);
    const cors = {
      'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0],
      'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, X-User',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    const json = (obj, status = 200) =>
      new Response(JSON.stringify(obj), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const path = new URL(req.url).pathname.replace(/\/+$/, '');
    if (path === '' || path === '/api/health') {
      return json({
        ok: true,
        service: 'little-days-api',
        configured: {
          users: userList(env).length > 0,
          dataRepo: !!env.DATA_REPO,
          githubToken: !!env.GITHUB_TOKEN,
          coachKey: !!(env.OPENAI_API_KEY || env.ANTHROPIC_API_KEY || env.AI),
        },
        coach: env.OPENAI_API_KEY ? 'openai' : env.ANTHROPIC_API_KEY ? 'anthropic' : env.AI ? 'cloudflare' : 'none',
      });
    }

    const user = normUser(req.headers.get('X-User'));
    if (!user || !userList(env).includes(user)) return json({ error: 'unknown_user' }, 401);

    try {
      if (path === '/api/login' && req.method === 'POST') return json({ ok: true, user });

      if (path === '/api/data' && req.method === 'GET') {
        const f = await readFile(env, user);
        return json({ data: f ? f.data : null });
      }

      if (path === '/api/data' && req.method === 'PUT') {
        const text = await req.text();
        if (text.length > MAX_BODY) return json({ error: 'too_large' }, 413);
        let body;
        try { body = JSON.parse(text); } catch { return json({ error: 'bad_json' }, 400); }
        if (!body || typeof body.data !== 'object' || body.data === null || Array.isArray(body.data)) return json({ error: 'bad_data' }, 400);
        await writeFile(env, user, body.data);
        return json({ ok: true });
      }

      if (path === '/api/chat' && req.method === 'POST') {
        const body = await req.json().catch(() => null);
        if (!body || !Array.isArray(body.messages)) return json({ error: 'bad_request' }, 400);
        const messages = cleanMessages(body.messages);
        if (!messages.length) return json({ error: 'bad_request' }, 400);
        const today = /^\d{4}-\d\d-\d\d$/.test(body.today || '') ? body.today : new Date().toISOString().slice(0, 10);
        const out = await runCoach(env, messages, String(body.context || '').slice(0, 14000), body.lang === 'fr' ? 'fr' : 'en', today);
        return json(out);
      }

      return json({ error: 'not_found' }, 404);
    } catch (e) {
      const msg = String((e && e.message) || e);
      const status = /^(anthropic_|openai_|coach_|workersai_)/.test(msg) ? 502 : 500;
      return json({ error: status === 502 ? 'coach_unavailable' : 'server_error', detail: msg.slice(0, 200) }, status);
    }
  },
};

/* ---------- users ---------- */
function normUser(s) {
  const u = String(s || '').trim().toLowerCase();
  return /^[a-z0-9._-]{2,40}$/.test(u) ? u : '';
}
function userList(env) {
  return String(env.USERS || '').split(/[,\s]+/).map(normUser).filter(Boolean);
}

/* ---------- GitHub storage ---------- */
function ghHeaders(env) {
  return {
    Authorization: 'Bearer ' + env.GITHUB_TOKEN,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'little-days-api',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}
const fileUrl = (env, user) => `${GH}/repos/${env.DATA_REPO}/contents/users/${user}.json`;

async function readFile(env, user) {
  const r = await fetch(fileUrl(env, user), { headers: ghHeaders(env) });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error('github_read_' + r.status);
  const j = await r.json();
  return { sha: j.sha, data: JSON.parse(b64decode(j.content || '')) };
}

async function writeFile(env, user, data) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await readFile(env, user);
    const body = {
      message: `Update ${user} · ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
      content: b64encode(JSON.stringify(data, null, 1)),
      ...(cur ? { sha: cur.sha } : {}),
    };
    const r = await fetch(fileUrl(env, user), {
      method: 'PUT',
      headers: { ...ghHeaders(env), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (r.ok) return;
    if (r.status !== 409 && r.status !== 422) throw new Error('github_write_' + r.status);
  }
  throw new Error('github_conflict');
}

function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/* ---------- Coach ---------- */
function cleanMessages(list) {
  const out = [];
  for (const m of list.slice(-24)) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') continue;
    const content = m.content.trim().slice(0, 4000);
    if (!content) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + content;
    else out.push({ role: m.role, content });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  if (!out.length || out[out.length - 1].role !== 'user') return [];
  return out;
}

const TOOLS = [
  {
    name: 'save_to_record',
    description:
      "Save one fact the parent has told you into the baby's permanent record: a weight, length, head size, temperature, symptom, medicine given, vaccine, doctor visit, sleep pattern, feeding change, a first/milestone, or another note worth keeping. Only save facts the parent actually stated — never guess or invent values. Call once per fact.",
    input_schema: {
      type: 'object',
      properties: {
        type: { type: 'string', enum: RECORD_TYPES },
        value: { type: 'string', description: 'The fact with units, e.g. "4.2 kg", "37.9 °C", "First real smile", "Paracetamol given at 14:00"' },
        date: { type: 'string', description: 'YYYY-MM-DD when it happened. Use today if not stated.' },
        note: { type: 'string', description: 'Optional short extra detail' },
      },
      required: ['type', 'value'],
    },
  },
];

function systemPrompt(lang, ctx, today) {
  return `You are "Coach", the warm, knowledgeable baby-care assistant inside the Little Days app, used by a small private group of parents. Be like a supportive WHOOP-style coach: notice patterns in the baby's data, give clear, practical, encouraging guidance, and look after the parent's wellbeing too.

Language: reply in ${lang === 'fr' ? 'French' : 'English'}.
Style: this is read on a phone. Keep replies short and easy to scan: 2–6 short sentences, or a few bullet lines starting with "- ". Use **bold** sparingly for the key point. Use the baby's data below when relevant and point out trends (for example fewer wet diapers than usual, more feeds during a growth spurt). Ask at most one question when you need more information.

Record keeping: when the parent tells you a concrete fact worth keeping (weight, length, head size, temperature, symptom, medicine, vaccine, doctor visit, first/milestone, sleep or feeding change), call save_to_record once per fact, then briefly confirm what you saved. Never invent values.

Safety: you are not a doctor and cannot examine the baby. Base advice on mainstream guidance (AAP, WHO, NHS). For any red flag — a temperature of 38.0 °C or more in a baby under 3 months; breathing that is fast, hard or noisy, or pauses; blue or grey lips; a baby who is floppy, very sleepy or hard to wake; far fewer wet diapers; yellow skin spreading or yellow eyes; green or forceful repeated vomiting; blood in the stool; a seizure; or the parent feeling something is very wrong — say clearly and first that they should call their doctor now or go to the emergency department (UAE ambulance: 998). Do not give medicine doses; tell them to follow the product label or ask their pharmacist or doctor. If the parent seems low, anxious or overwhelmed, respond with warmth and encourage them to talk to their doctor; if they mention thoughts of harming themselves or the baby, urge them to get help right away (998 in an emergency).

Today is ${today}.

Baby data from the app:
${ctx || '(no data yet)'}`;
}

function cleanRecord(input, today) {
  if (!input || !RECORD_TYPES.includes(input.type)) return null;
  const value = String(input.value || '').trim().slice(0, 140);
  if (!value) return null;
  const date = /^\d{4}-\d\d-\d\d$/.test(input.date || '') ? input.date : today;
  const note = String(input.note || '').trim().slice(0, 300);
  return { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), type: input.type, value, date, note, by: 'coach', at: new Date().toISOString() };
}

async function runCoach(env, messages, ctx, lang, today) {
  if (env.OPENAI_API_KEY) return runCoachOpenAI(env, messages, ctx, lang, today);
  if (!env.ANTHROPIC_API_KEY && env.AI) return runCoachWorkersAI(env, messages, ctx, lang, today);
  if (!env.ANTHROPIC_API_KEY) throw new Error('coach_not_configured');
  const system = systemPrompt(lang, ctx, today);
  const convo = messages.slice();
  const saved = [];
  for (let round = 0; round < 4; round++) {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: env.MODEL || 'claude-sonnet-5-5', max_tokens: 1200, system, tools: TOOLS, messages: convo }),
    });
    if (!r.ok) throw new Error('anthropic_' + r.status + ' ' + (await r.text()).slice(0, 150));
    const j = await r.json();
    const blocks = Array.isArray(j.content) ? j.content : [];
    const uses = blocks.filter((b) => b.type === 'tool_use');
    if (j.stop_reason !== 'tool_use' || !uses.length) {
      const reply = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      return { reply, records: saved };
    }
    convo.push({ role: 'assistant', content: blocks });
    convo.push({
      role: 'user',
      content: uses.map((u) => {
        const rec = u.name === 'save_to_record' ? cleanRecord(u.input, today) : null;
        if (rec) saved.push(rec);
        return { type: 'tool_result', tool_use_id: u.id, content: rec ? 'Saved to the record.' : 'Not saved: type or value missing.' };
      }),
    });
  }
  return { reply: lang === 'fr' ? "C'est noté." : 'Noted.', records: saved };
}

/* ---------- Coach on OpenAI (GPT) — Responses API ---------- */
const OPENAI_TOOLS = TOOLS.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema }));

function openaiText(out) {
  return (Array.isArray(out) ? out : [])
    .filter((o) => o && o.type === 'message')
    .flatMap((o) => (Array.isArray(o.content) ? o.content : []))
    .filter((c) => c && (c.type === 'output_text' || c.type === 'text') && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n')
    .trim();
}

async function runCoachOpenAI(env, messages, ctx, lang, today) {
  const instructions = systemPrompt(lang, ctx, today);
  const saved = [];
  let input = messages.map((m) => ({ role: m.role, content: m.content }));
  let previous = null;
  for (let round = 0; round < 4; round++) {
    const body = { model: env.OPENAI_MODEL || 'gpt-6.2-sol', instructions, tools: OPENAI_TOOLS, input, max_output_tokens: 1500 };
    if (previous) body.previous_response_id = previous;
    const r = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + env.OPENAI_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error('openai_' + r.status + ' ' + (await r.text()).slice(0, 150));
    const j = await r.json();
    const out = Array.isArray(j.output) ? j.output : [];
    const calls = out.filter((o) => o && o.type === 'function_call');
    if (!calls.length) return { reply: openaiText(out) || (typeof j.output_text === 'string' ? j.output_text.trim() : ''), records: saved };
    previous = j.id;
    input = calls.map((c) => {
      let args = {};
      try { args = JSON.parse(c.arguments || '{}'); } catch {}
      const rec = c.name === 'save_to_record' ? cleanRecord(args, today) : null;
      if (rec) saved.push(rec);
      return { type: 'function_call_output', call_id: c.call_id, output: rec ? 'Saved to the record.' : 'Not saved: type or value missing.' };
    });
  }
  return { reply: lang === 'fr' ? "C'est noté." : 'Noted.', records: saved };
}

/* ---------- Coach on Cloudflare Workers AI (free, no key) ---------- */
// Records are requested as a tagged JSON line, which is parsed out and never shown.
const RECORD_TAG = 'RECORD_JSON:';
async function runCoachWorkersAI(env, messages, ctx, lang, today) {
  const system =
    systemPrompt(lang, ctx, today).replace(/call save_to_record once per fact, then briefly confirm what you saved/, 'briefly confirm what you saved') +
    `\n\nSaving facts: when the parent states a concrete fact worth keeping, add at the very END of your reply one line per fact, exactly like:\n${RECORD_TAG} {"type":"weight","value":"4.2 kg","date":"${today}","note":""}\ntype must be one of: ${RECORD_TYPES.join(', ')}. Only facts the parent actually stated. Never mention these lines.`;
  let j;
  try {
    j = await env.AI.run(env.WORKERS_AI_MODEL || '@cf/meta/llama-3.3-70b-instruct-fp8-fast', {
      messages: [{ role: 'system', content: system }, ...messages.slice(-12)],
      max_tokens: 900,
    });
  } catch (e) {
    throw new Error('workersai_' + String((e && e.message) || e).slice(0, 120));
  }
  let text = String((j && (j.response ?? (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content))) || '');
  const saved = [];
  text = text
    .split('\n')
    .filter((line) => {
      const i = line.indexOf(RECORD_TAG);
      if (i < 0) return true;
      try {
        const rec = cleanRecord(JSON.parse(line.slice(i + RECORD_TAG.length).trim()), today);
        if (rec) saved.push(rec);
      } catch {}
      return false;
    })
    .join('\n')
    .trim();
  return { reply: text || (lang === 'fr' ? "C'est noté." : 'Noted.'), records: saved };
}
