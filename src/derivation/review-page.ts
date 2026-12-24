import type { ProposedSpec } from "./approve";

/**
 * One self-contained HTML page for deciding what gets built. For each proposed spec a person picks Build, Skip or Change and can leave a
 * note for their agent. In Lavish ("lavish-axi <page>") one press queues all the answers as a single message the agent reads with
 * "lavish-axi poll"; opened without Lavish, "Copy decisions" gives the same answers as text to paste into the chat. Nothing here writes a
 * file: the agent applies the answers with scripts/apply-decisions.ts, so a spec is only approved by a named person's say-so.
 */
const esc = (s: unknown): string => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const CSS = String.raw`
:root{--bg:#0a0e13;--panel:#111821;--panel2:#16202b;--line:#233040;--text:#d5e1ee;--mute:#7f93a8;--build:#3ddc97;--skip:#ff6b7a;--change:#ffc857;--cyan:#5ad1ff}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.wrap{max-width:1040px;margin:0 auto;padding:0 20px 120px}
header.top{padding:28px 0 14px}
h1{font-size:20px;margin:0 0 4px;letter-spacing:.02em}
h1 b{color:var(--cyan);font-weight:600}
.sub{color:var(--mute);font-size:12px}
.bar{position:sticky;top:0;z-index:5;background:rgba(10,14,19,.94);backdrop-filter:blur(6px);border-bottom:1px solid var(--line);margin:0 -20px;padding:10px 20px;display:flex;gap:14px;align-items:center;flex-wrap:wrap}
.tally{display:flex;gap:8px;flex-wrap:wrap}
.tally span{border:1px solid var(--line);border-radius:4px;padding:2px 8px;font-size:12px;background:var(--panel)}
.tally b{font-weight:700}
.t-build b{color:var(--build)}.t-skip b{color:var(--skip)}.t-change b{color:var(--change)}.t-none b{color:var(--mute)}
.bar .sp{flex:1}
input[type=text],textarea{background:#0d141c;border:1px solid var(--line);color:var(--text);border-radius:5px;font:inherit;padding:6px 9px}
input[type=text]:focus,textarea:focus{outline:1px solid var(--cyan);border-color:var(--cyan)}
#by{width:210px}
textarea{width:100%;min-height:34px;resize:vertical}
button{font:inherit;cursor:pointer;border-radius:5px;border:1px solid var(--line);background:var(--panel2);color:var(--text);padding:6px 12px}
button:hover{border-color:var(--cyan)}
button.primary{background:var(--build);color:#04140d;border-color:var(--build);font-weight:700}
button.primary:hover{filter:brightness(1.08)}
button.ghost{background:transparent}
.msg{min-height:20px;margin:10px 0;font-size:13px}
.msg.err{color:var(--skip)}.msg.ok{color:var(--build)}
section.slice{margin:26px 0}
.slice-h{display:flex;align-items:center;gap:10px;border-bottom:1px solid var(--line);padding-bottom:6px;margin-bottom:10px}
.slice-h h2{font-size:15px;margin:0;color:var(--cyan)}
.slice-h .n{color:var(--mute);font-size:12px}
.slice-h .sp{flex:1}
.slice-h button{padding:2px 9px;font-size:12px}
article.card{background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--mute);border-radius:6px;padding:12px 14px;margin:10px 0}
article.card:focus{outline:1px solid var(--cyan)}
article.card[data-state=build]{border-left-color:var(--build)}
article.card[data-state=skip]{border-left-color:var(--skip);opacity:.82}
article.card[data-state=change]{border-left-color:var(--change)}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.id{font-weight:700}
.chip{font-size:11px;border:1px solid var(--line);border-radius:10px;padding:0 8px;color:var(--mute)}
.chip.warn{border-color:var(--change);color:var(--change)}
.chip.bad{border-color:var(--skip);color:var(--skip)}
ol.steps{margin:8px 0 10px;padding-left:22px;color:var(--text)}
ol.steps li{margin:3px 0}
.go{color:var(--cyan)}
.req{color:var(--mute);font-size:12px}
.shows{color:var(--mute);font-size:12px;display:block}
.choose{display:inline-flex;border:1px solid var(--line);border-radius:6px;overflow:hidden}
.seg{display:flex;align-items:center;gap:6px;padding:4px 14px;cursor:pointer;background:var(--panel2);border-right:1px solid var(--line);font-size:13px}
.seg:last-child{border-right:0}
.seg input{accent-color:var(--cyan)}
.seg:has(input:checked).b{background:rgba(61,220,151,.18);color:var(--build)}
.seg:has(input:checked).s{background:rgba(255,107,122,.18);color:var(--skip)}
.seg:has(input:checked).c{background:rgba(255,200,87,.18);color:var(--change)}
.note{margin-top:8px}
kbd{border:1px solid var(--line);border-bottom-width:2px;border-radius:3px;padding:0 5px;font-size:11px;color:var(--mute)}
details{margin:8px 0;color:var(--mute)}
details summary{cursor:pointer}
.settled{font-size:12px;color:var(--mute);padding:3px 0}
.settled b{color:var(--build)}
pre#payload{background:#0d141c;border:1px solid var(--line);padding:10px;border-radius:5px;overflow:auto;max-height:260px;color:var(--text)}
.empty{border:1px dashed var(--line);border-radius:6px;padding:26px;text-align:center;color:var(--mute);margin:26px 0}
footer.help{color:var(--mute);font-size:12px;margin-top:30px;border-top:1px solid var(--line);padding-top:12px}
`;

const SCRIPT = String.raw`
(function () {
  var cards = [].slice.call(document.querySelectorAll('[data-spec]'));
  var form = document.getElementById('review');
  var msg = document.getElementById('msg');
  function val(c) { var r = c.querySelector('input[type=radio]:checked'); return r ? r.value : ''; }
  function tally() {
    var t = { build: 0, skip: 0, change: 0, none: 0 };
    cards.forEach(function (c) { var v = val(c); t[v || 'none']++; c.setAttribute('data-state', v || 'none'); });
    ['build', 'skip', 'change', 'none'].forEach(function (k) { var e = document.getElementById('n-' + k); if (e) e.textContent = t[k]; });
    return t;
  }
  function collect() {
    var out = [];
    cards.forEach(function (c) {
      var v = val(c); if (!v) return;
      var ta = c.querySelector('textarea'); var comment = ta ? ta.value.trim() : '';
      var d = { slice: c.getAttribute('data-slice'), id: c.getAttribute('data-id'), decision: v };
      if (comment) d.comment = comment;
      out.push(d);
    });
    return out;
  }
  function say(text, kind) { msg.textContent = text; msg.className = 'msg ' + (kind || ''); }
  function check() {
    var by = document.getElementById('by').value.trim();
    if (by.length < 3 || !/\s|[a-z]{3}/i.test(by)) { say('Type your full name first: approving a spec is recorded under it.', 'err'); document.getElementById('by').focus(); return null; }
    var ds = collect();
    if (!ds.length) { say('Nothing is decided yet. Choose Build, Skip or Change on at least one spec.', 'err'); return null; }
    for (var i = 0; i < ds.length; i++) if (ds[i].decision === 'change' && !ds[i].comment) {
      say('"Change" needs a note saying what to change (' + ds[i].slice + '/' + ds[i].id + ').', 'err');
      var card = document.querySelector('[data-spec="' + ds[i].slice + '/' + ds[i].id + '"]'); if (card) { card.scrollIntoView({ block: 'center' }); card.querySelector('textarea').focus(); }
      return null;
    }
    var gen = document.getElementById('general').value.trim();
    var data = { by: by, decisions: ds }; if (gen) data.general = gen;
    document.getElementById('payload').textContent = JSON.stringify(data, null, 2);
    return data;
  }
  function counts(ds) { var c = { build: 0, skip: 0, change: 0 }; ds.forEach(function (d) { c[d.decision]++; }); return c; }
  try { localStorage.getItem('x'); var saved = JSON.parse(localStorage.getItem('cp-by') || '""'); if (saved) document.getElementById('by').value = saved; } catch (e) {}
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var data = check(); if (!data) return;
    try { localStorage.setItem('cp-by', JSON.stringify(data.by)); } catch (e) {}
    var c = counts(data.decisions), home = form.getAttribute('data-home');
    var text = 'Review decisions from ' + data.by + ': ' + c.build + ' to build, ' + c.skip + ' to skip, ' + c.change + ' to change. '
      + 'Save the JSON in data to a file and apply it with: npx tsx scripts/apply-decisions.ts ' + home + ' < that-file. '
      + 'Then act on every change request and every comment, and tell me what you did.';
    if (window.lavish && typeof window.lavish.queuePrompt === 'function') {
      window.lavish.queuePrompt(text, { tag: 'spec-decisions', text: 'Apply ' + data.decisions.length + ' spec decisions', element: form, data: data });
      say('Queued for your agent (' + c.build + ' build, ' + c.skip + ' skip, ' + c.change + ' change). Press Send in Lavish to deliver it. You can still change answers and queue again.', 'ok');
    } else {
      say('This page is not open in Lavish, so nothing was sent. Press "Copy decisions" and paste them into your chat.', 'err');
    }
  });
  document.getElementById('copy').addEventListener('click', function () {
    var data = check(); if (!data) return;
    var txt = JSON.stringify(data, null, 2);
    var done = function () { say('Copied. Paste it into your chat and ask your agent to apply it with scripts/apply-decisions.ts.', 'ok'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, function () { document.getElementById('payload-box').open = true; say('Could not copy; the text is open below, select it and copy.', 'err'); });
    else { document.getElementById('payload-box').open = true; say('Select the text below and copy it.', 'err'); }
  });
  document.addEventListener('change', function (ev) { if (ev.target && ev.target.type === 'radio') tally(); });
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t && t.tagName === 'TEXTAREA' && t.closest) { var c = t.closest('[data-spec]'); if (c && !val(c) && t.value.trim()) { c.querySelector('input[value="change"]').checked = true; tally(); } }
  });
  [].slice.call(document.querySelectorAll('[data-bulk]')).forEach(function (b) {
    b.addEventListener('click', function () {
      var slice = b.getAttribute('data-slice'), to = b.getAttribute('data-bulk');
      cards.forEach(function (c) { if (c.getAttribute('data-slice') !== slice) return; var r = c.querySelector('input[value="' + to + '"]'); if (r) r.checked = true; });
      tally();
    });
  });
  document.addEventListener('keydown', function (ev) {
    var t = ev.target; if (!t || !t.closest) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || ev.metaKey || ev.ctrlKey || ev.altKey) return;
    var card = t.closest('[data-spec]');
    var k = ev.key.toLowerCase();
    if (card && (k === 'b' || k === 's' || k === 'c')) {
      var to = k === 'b' ? 'build' : k === 's' ? 'skip' : 'change';
      card.querySelector('input[value="' + to + '"]').checked = true; tally();
      if (to === 'change') card.querySelector('textarea').focus();
      ev.preventDefault(); return;
    }
    if (k === 'j' || k === 'k') {
      var i = cards.indexOf(card); var n = k === 'j' ? i + 1 : i - 1; if (i < 0) n = 0;
      if (cards[n]) { cards[n].focus(); cards[n].scrollIntoView({ block: 'center' }); ev.preventDefault(); }
    }
  });
  tally();
})();
`;

function card(slice: string, s: ProposedSpec): string {
  const key = `${slice}/${s.id}`;
  /** Nothing starts on Build: approving is a choice a person makes. Error pages start on Skip, the safe side. */
  const pre = s.decision ?? (s.looksBroken ? "skip" : "");
  const flags = [
    s.looksBroken ? '<span class="chip bad" title="Building this would teach the phone to copy a failure">looks like an error page</span>' : "",
    s.changedSince ? `<span class="chip warn" title="It was recorded again and the new recording says something different from the one that was approved">changed since ${esc(s.changedSince.by)} approved it</span>` : "",
    s.standIns?.length ? `<span class="chip warn" title="The data on this screen came from a stand-in, not the real service">made-up data from ${esc(s.standIns.join(", "))}</span>` : "",
    s.unreadable ? '<span class="chip bad">could not be read</span>' : "",
  ].join("");
  const steps = (s.outline?.length ? s.outline : []).map((st) =>
    `<li>${esc(st.action)}${st.goesTo ? ` <span class="go">&rarr; ${esc(st.goesTo)}</span>` : ""}${st.requests ? ` <span class="req">· ${st.requests} request${st.requests === 1 ? "" : "s"}</span>` : ""}${st.shows.length ? `<span class="shows">shows: ${esc(st.shows.join(" | "))}</span>` : ""}</li>`).join("");
  const radio = (v: "build" | "skip" | "change", label: string, cls: string) =>
    `<label class="seg ${cls}"><input type="radio" name="d:${esc(key)}" value="${v}"${pre === v ? " checked" : ""}> ${label}</label>`;
  return `<article class="card" tabindex="0" data-spec="${esc(key)}" data-slice="${esc(slice)}" data-id="${esc(s.id)}" data-state="${esc(pre || "none")}">
  <div class="row"><span class="id">${esc(s.id)}</span>${s.opens ? `<span class="chip">${esc(s.opens)}</span>` : ""}${s.as ? `<span class="chip">as ${esc(s.as)}</span>` : ""}${flags}</div>
  <ol class="steps">${steps || `<li>${esc(s.shows?.join(" | ") ?? "no steps recorded")}</li>`}</ol>
  <div class="row"><div class="choose">${radio("build", "Build", "b")}${radio("skip", "Skip", "s")}${radio("change", "Change", "c")}</div><span class="req"><kbd>b</kbd> <kbd>s</kbd> <kbd>c</kbd></span></div>
  <div class="note"><textarea placeholder="Note for your agent (needed for Change)">${esc(s.comment ?? "")}</textarea></div>
</article>`;
}

export function renderReviewPage(groups: { slice: string; specs: ProposedSpec[] }[], o: { appName: string; home: string }): string {
  const waiting = groups.map((g) => ({ slice: g.slice, open: g.specs.filter((s) => !s.approved), done: g.specs.filter((s) => s.approved) }));
  const total = waiting.reduce((n, g) => n + g.open.length, 0);
  const sections = waiting.map((g) => {
    const settled = g.done.length
      ? `<details><summary>${g.done.length} already approved</summary>${g.done.map((s) => `<div class="settled"><b>${esc(s.id)}</b> · Approved by ${esc(s.approvedBy ?? "someone")}${s.approvedAt ? " · " + esc(s.approvedAt.slice(0, 16).replace("T", " ")) : ""}</div>`).join("")}</details>` : "";
    if (!g.open.length) return `<section class="slice"><div class="slice-h"><h2>${esc(g.slice)}</h2><span class="n">all approved</span></div>${settled}</section>`;
    return `<section class="slice"><div class="slice-h"><h2>${esc(g.slice)}</h2><span class="n">${g.open.length} waiting</span><span class="sp"></span>
      <button type="button" class="ghost" data-bulk="build" data-slice="${esc(g.slice)}">all Build</button><button type="button" class="ghost" data-bulk="skip" data-slice="${esc(g.slice)}">all Skip</button></div>
      ${g.open.map((s) => card(g.slice, s)).join("")}${settled}</section>`;
  }).join("");
  const body = total
    ? `<form id="review" data-lavish-question="spec-decisions" data-home="${esc(o.home)}">
<div class="bar"><div class="tally"><span class="t-build"><b id="n-build">0</b> build</span><span class="t-skip"><b id="n-skip">0</b> skip</span><span class="t-change"><b id="n-change">0</b> change</span><span class="t-none"><b id="n-none">0</b> undecided</span></div>
<span class="sp"></span><input type="text" id="by" placeholder="Your full name" autocomplete="name" aria-label="Your full name"><button type="button" id="copy">Copy decisions</button><button type="submit" class="primary">Queue decisions</button></div>
<div id="msg" class="msg" role="status"></div>${sections}
<section class="slice"><div class="slice-h"><h2>Notes for the whole run</h2></div><textarea id="general" placeholder="Anything the agent should know that is not about one spec"></textarea></section>
<details id="payload-box"><summary>What will be sent</summary><pre id="payload">Fill in your name and choices, then press Queue or Copy.</pre></details></form>`
    : `<div class="empty">Nothing is waiting. Every proposed spec has been approved.</div>${sections}<textarea id="general" hidden></textarea>`;
  return `<!DOCTYPE html>
<html lang="en" data-lavish-annotate="off"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spec review · ${esc(o.appName)}</title><style>${CSS}</style></head>
<body><div class="wrap">
<header class="top"><h1>Spec review <b>·</b> ${esc(o.appName)}</h1><div class="sub">${total} spec${total === 1 ? "" : "s"} waiting · files in ${esc(o.home)}</div></header>
${body}
<footer class="help"><b>Build</b> approves the spec under your name, so the phone screen is judged against it. <b>Skip</b> keeps it out for good. <b>Change</b> leaves it waiting and sends your note to the agent. Specs marked "made-up data" were recorded against a stand-in service, so check the values look right before you build them. Keys: <kbd>j</kbd>/<kbd>k</kbd> move, <kbd>b</kbd> <kbd>s</kbd> <kbd>c</kbd> choose.</footer>
</div><script>${SCRIPT}</script></body></html>
`;
}
