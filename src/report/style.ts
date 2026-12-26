// Report styles. Dark GhostAudit palette by default, light theme via [data-theme=light].
// Depth carries meaning: controls with findings rise, healthy ones lie flat.
export const REPORT_CSS = `
:root,[data-theme=dark]{color-scheme:dark;--canvas:#0B0D10;--surface:#13161B;--elev:#1A1E25;--line:#292E37;--line-soft:#1F232A;--ink:#E7E9EE;--muted:#9AA1AD;--faint:#6B7280;
--accent:#A78BFA;--on-accent:#0B0D10;--ok:#34D399;--warn:#FBBF24;--err:#F87171;--ghost:#D9DCE3;--floor:#A78BFA;
--lift:0 1px 0 rgba(255,255,255,.04) inset,0 24px 48px -28px rgba(0,0,0,.9);--glow:0 0 0 1px color-mix(in srgb,var(--accent) 55%,transparent),0 12px 32px -12px color-mix(in srgb,var(--accent) 45%,transparent)}
[data-theme=light]{color-scheme:light;--canvas:#F3F4F7;--surface:#FFFFFF;--elev:#EEF0F4;--line:#D9DCE3;--line-soft:#E9EBF0;--ink:#161A20;--muted:#5A6270;--faint:#7C8493;
--accent:#6D4FD8;--on-accent:#FFFFFF;--ok:#0F8A5F;--warn:#9A6700;--err:#C2373A;--ghost:#8C93A3;--floor:#6D4FD8;
--lift:0 1px 0 rgba(255,255,255,.9) inset,0 22px 40px -30px rgba(22,26,32,.45)}
:root{--r-lg:14px;--r:10px;--r-sm:7px;--ease:cubic-bezier(.2,.8,.2,1);
--sans:"Geist","Segoe UI Variable Text","Segoe UI Variable","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif;
--display:"Geist","Segoe UI Variable Display","Segoe UI Variable","Segoe UI",system-ui,-apple-system,sans-serif;
--mono:"Geist Mono","Cascadia Code","Cascadia Mono",ui-monospace,"SFMono-Regular",Consolas,Menlo,monospace}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;background:var(--canvas)}
body{margin:0;background:var(--canvas);color:var(--ink);font:15px/1.55 var(--sans);overflow-x:hidden;-webkit-font-smoothing:antialiased}
.mono,code{font-family:var(--mono);font-size:13px;overflow-wrap:anywhere}
.small{font-size:13px}.fine{font-size:12.5px;color:var(--muted);margin:8px 0 0;max-width:72ch}.muted{color:var(--muted)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.skip{position:absolute;left:-999px;top:8px;background:var(--accent);color:var(--on-accent);padding:10px 16px;border-radius:var(--r-sm);z-index:20}.skip:focus{left:8px}
.wrap{max-width:1280px;margin:0 auto;padding:0 28px}
a{color:var(--accent);text-underline-offset:3px}
:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
h2,h3,h4{font-family:var(--display);letter-spacing:-.01em}

/* ---------- header ---------- */
.top{position:relative;border-bottom:1px solid var(--line);background:linear-gradient(180deg,var(--surface),var(--canvas));margin-bottom:28px;overflow:clip}
.top .wrap{position:relative;display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:8px 40px;padding-top:20px;padding-bottom:24px;align-items:center}
.brandline{grid-column:1/-1;display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px}
.brand{display:inline-flex;align-items:center;gap:10px;font-family:var(--display);font-weight:650;font-size:17px;letter-spacing:-.01em}
.brand svg{width:26px;height:26px;flex:none;filter:drop-shadow(0 6px 14px color-mix(in srgb,var(--accent) 45%,transparent))}
.project{font-weight:600;color:var(--muted)}
.project::before{content:"/";margin-right:12px;color:var(--line)}
.fixture-badge{font-size:12.5px;border:1px solid color-mix(in srgb,var(--accent) 45%,var(--line));color:var(--accent);background:color-mix(in srgb,var(--accent) 10%,transparent);border-radius:999px;padding:3px 11px}
.runmeta{color:var(--muted);font-size:13px;margin:0 0 10px;font-variant-numeric:tabular-nums}
.tools{margin-left:auto;display:flex;gap:8px}
.hero-copy{min-width:0;padding:18px 0 4px}
.summary{font-family:var(--display);font-size:clamp(22px,2.3vw,30px);line-height:1.22;font-weight:600;letter-spacing:-.02em;margin:0 0 20px;max-width:30ch;text-wrap:balance}
.stats{display:flex;flex-wrap:wrap;gap:0;margin:0;border:1px solid var(--line);border-radius:var(--r-lg);background:color-mix(in srgb,var(--surface) 80%,transparent);width:max-content;max-width:100%}
.stats div{min-width:0;padding:10px 18px;border-left:1px solid var(--line)}.stats div:first-child{border-left:0}
.stats dt{font-size:12px;color:var(--muted)}.stats dd{margin:2px 0 0;font-family:var(--display);font-weight:650;font-size:20px;font-variant-numeric:tabular-nums;letter-spacing:-.01em}

/* ---------- the control field: one raised block per tested control ---------- */
.field{position:relative;min-width:0;display:grid;grid-template-rows:auto 250px auto;gap:6px}
.field-view{position:relative;min-width:0;perspective:1400px;perspective-origin:50% 20%;overflow:clip;border-radius:var(--r-lg)}
.field-stage{--s:1;position:absolute;left:50%;top:50%;transform-style:preserve-3d;transform:translate(-50%,-50%) scale(var(--s)) rotateX(58deg) rotateZ(-40deg);transition:transform .6s var(--ease)}
.field-view:hover .field-stage{transform:translate(-50%,-50%) scale(var(--s)) rotateX(52deg) rotateZ(-34deg)}
.floor{position:absolute;inset:-70px;border-radius:24px;transform:translateZ(-1px);background:
 linear-gradient(var(--line-soft) 1px,transparent 1px) 0 0/31px 31px,
 linear-gradient(90deg,var(--line-soft) 1px,transparent 1px) 0 0/31px 31px;
 -webkit-mask-image:radial-gradient(closest-side,#000 55%,transparent);mask-image:radial-gradient(closest-side,#000 55%,transparent)}
.floor::after{content:"";position:absolute;inset:30%;border-radius:50%;background:radial-gradient(closest-side,color-mix(in srgb,var(--floor) 22%,transparent),transparent);filter:blur(8px)}
.tiles{position:relative;display:grid;grid-template-columns:repeat(var(--cols),52px);gap:10px;transform-style:preserve-3d;list-style:none;margin:0;padding:0}
.tiles li{transform-style:preserve-3d}
.tile{--h:8px;--c:var(--ok);position:relative;display:block;width:52px;height:52px;padding:0;border:0;background:none;cursor:pointer;transform-style:preserve-3d;font:inherit;color:inherit}
.tile .t-top,.tile .t-front,.tile .t-side{position:absolute;display:block;transition:transform .35s var(--ease),height .35s var(--ease),width .35s var(--ease),box-shadow .35s var(--ease),filter .35s}
.tile .t-top{inset:0;border-radius:6px;background:var(--c);transform:translateZ(var(--h));box-shadow:inset 0 0 0 1px rgba(255,255,255,.25);animation:rise .9s var(--ease) backwards;animation-delay:calc(var(--i) * 70ms + 150ms)}
.tile .t-front{left:0;bottom:0;width:100%;height:var(--h);transform-origin:bottom;transform:rotateX(-90deg);background:color-mix(in srgb,var(--c) 62%,#000);border-radius:0 0 4px 4px;animation:growh .9s var(--ease) backwards;animation-delay:calc(var(--i) * 70ms + 150ms)}
.tile .t-side{right:0;top:0;height:100%;width:var(--h);transform-origin:right;transform:rotateY(90deg);background:color-mix(in srgb,var(--c) 42%,#000);border-radius:0 4px 4px 0;animation:groww .9s var(--ease) backwards;animation-delay:calc(var(--i) * 70ms + 150ms)}
.tile:hover,.tile:focus-visible{--h:calc(var(--base) + 16px)}
.tile:focus-visible{outline:none}.tile:focus-visible .t-top{box-shadow:0 0 0 3px var(--canvas),0 0 0 5px var(--accent)}
.tile[aria-current=true] .t-top{box-shadow:inset 0 0 0 1px rgba(255,255,255,.5),0 0 0 3px var(--canvas),0 0 0 5px var(--ink),0 0 26px 4px color-mix(in srgb,var(--c) 70%,transparent)}
.tile.v-gap{--c:var(--accent);--base:46px;--h:46px}.tile.v-error{--c:var(--err);--base:46px;--h:46px}.tile.v-inert{--c:var(--ghost);--base:38px;--h:38px}
.tile.v-review{--c:var(--warn);--base:22px;--h:22px}.tile.v-effect{--c:var(--ok);--base:8px;--h:8px}
.tile.v-inconclusive{--c:var(--faint);--base:3px;--h:3px}.tile.v-inconclusive .t-top{background:transparent;box-shadow:inset 0 0 0 2px var(--faint)}
@keyframes rise{from{transform:translateZ(0)}}@keyframes growh{from{height:0}}@keyframes groww{from{width:0}}
.field-caption{display:flex;justify-content:center;flex-wrap:wrap;gap:6px 14px;font-size:12px;color:var(--muted)}
.field-caption b{color:var(--ink);font-weight:600}
.legend{display:flex;flex-wrap:wrap;gap:4px 12px;margin:0;padding:0;list-style:none}
.legend li{display:inline-flex;align-items:center;gap:6px}.legend i{width:10px;height:10px;border-radius:3px;background:var(--c);display:inline-block}
.legend .v-gap{--c:var(--accent)}.legend .v-error{--c:var(--err)}.legend .v-inert{--c:var(--ghost)}.legend .v-review{--c:var(--warn)}.legend .v-effect{--c:var(--ok)}.legend .v-inconclusive i{background:none;box-shadow:inset 0 0 0 1.5px var(--faint)}
.focusline{margin:0;text-align:center;font-size:13px;color:var(--muted);min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.focusline b{color:var(--ink)}

/* ---------- buttons ---------- */
.btn{font:inherit;font-size:14px;font-weight:500;display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:var(--r);background:var(--elev);color:var(--ink);cursor:pointer;text-decoration:none;
 box-shadow:0 1px 0 rgba(255,255,255,.05) inset,0 3px 0 -1px color-mix(in srgb,var(--line) 80%,#000);transition:transform .15s var(--ease),border-color .15s,box-shadow .15s,background .15s}
.btn:hover{border-color:color-mix(in srgb,var(--accent) 60%,var(--line));transform:translateY(-1px)}
.btn:active{transform:translateY(2px);box-shadow:0 0 0 0 transparent}
.btn svg{width:16px;height:16px;flex:none}

/* ---------- callouts ---------- */
.callout{border-radius:var(--r-lg);padding:14px 18px;margin:0 0 24px;border:1px solid var(--line);background:var(--surface)}
.callout-warn{border-color:color-mix(in srgb,var(--warn) 45%,var(--line));background:color-mix(in srgb,var(--warn) 9%,var(--surface))}
.callout-warn strong{color:var(--warn)}

/* ---------- workspace ---------- */
.workspace{display:grid;grid-template-columns:372px minmax(0,1fr);gap:24px;align-items:start}
.list-pane{position:sticky;top:16px;background:var(--surface);border:1px solid var(--line);border-radius:var(--r-lg);padding:14px;max-height:calc(100vh - 32px);overflow:auto;box-shadow:var(--lift)}
.filters{display:flex;gap:4px;margin-bottom:10px;padding:4px;border-radius:calc(var(--r) + 3px);background:var(--canvas);border:1px solid var(--line)}
.filter{flex:1;font:inherit;font-size:14px;font-weight:500;min-height:44px;border:0;background:transparent;border-radius:var(--r-sm);cursor:pointer;color:var(--muted);padding:0 8px;transition:background .2s var(--ease),color .2s,box-shadow .2s}
.filter:hover{color:var(--ink)}
.filter[aria-pressed=true]{background:var(--elev);color:var(--ink);box-shadow:0 1px 0 rgba(255,255,255,.06) inset,0 6px 16px -8px rgba(0,0,0,.7)}
.filter .count{font-variant-numeric:tabular-nums;margin-left:6px;color:var(--muted);font-size:12.5px}
.filter[aria-pressed=true] .count{color:var(--accent)}
.search input{width:100%;font:inherit;min-height:44px;padding:0 14px;border:1px solid var(--line);border-radius:var(--r);margin-bottom:10px;background:var(--canvas);color:var(--ink);transition:border-color .2s,box-shadow .2s}
.search input::placeholder{color:var(--faint)}
.search input:focus{outline:none;border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 25%,transparent)}
.rows{list-style:none;margin:0;padding:0;display:grid;gap:6px;perspective:900px}
.row{--c:var(--line);position:relative;display:grid;gap:4px;padding:11px 12px 11px 16px;border:1px solid transparent;border-radius:var(--r);text-decoration:none;color:var(--ink);min-height:44px;background:color-mix(in srgb,var(--elev) 55%,transparent);transition:transform .25s var(--ease),background .2s,border-color .2s,box-shadow .25s}
.row::before{content:"";position:absolute;left:5px;top:10px;bottom:10px;width:3px;border-radius:3px;background:var(--c)}
.row:hover{background:var(--elev);transform:translateZ(14px) rotateX(4deg)}
.row[aria-current=true]{background:var(--elev);border-color:color-mix(in srgb,var(--c) 55%,var(--line));box-shadow:0 14px 30px -18px color-mix(in srgb,var(--c) 70%,transparent)}
.row[data-v=v-gap]{--c:var(--accent)}.row[data-v=v-error]{--c:var(--err)}.row[data-v=v-inert]{--c:var(--ghost)}.row[data-v=v-review]{--c:var(--warn)}.row[data-v=v-effect]{--c:var(--ok)}.row[data-v=v-inconclusive]{--c:var(--faint)}
.row-top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
.row-label{font-weight:600;overflow-wrap:anywhere}
.row-path{color:var(--muted);font-size:12px}
.badge{display:inline-flex;align-items:center;gap:6px;white-space:nowrap;font-size:12px;font-weight:600;border-radius:999px;padding:2px 9px;border:1px solid transparent;--c:var(--muted);color:var(--c);background:color-mix(in srgb,var(--c) 13%,transparent);border-color:color-mix(in srgb,var(--c) 35%,transparent)}
.badge::before{content:"";width:6px;height:6px;border-radius:2px;background:var(--c)}
.v-error{--c:var(--err)}.v-gap{--c:var(--accent)}.v-inert{--c:var(--ghost)}.v-review{--c:var(--warn)}.v-effect{--c:var(--ok)}
.badge.v-inconclusive{--c:var(--muted);background:transparent;border-style:dashed}
.filtered-empty{padding:20px 12px;text-align:center;color:var(--muted)}
.clean{margin:16px 4px 0;color:var(--muted)}

/* ---------- detail ---------- */
.detail-pane{min-width:0}
.detail{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-lg);padding:28px;min-width:0;box-shadow:var(--lift);animation:enter .45s var(--ease)}
@keyframes enter{from{transform:perspective(1200px) translateZ(-40px) rotateX(3deg);opacity:.4}}
.detail:focus{outline:none}
.back{display:none}
.eyebrow{margin:0 0 10px;display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;font-size:13px;color:var(--muted)}
.question{font-size:clamp(20px,1.9vw,25px);line-height:1.3;font-weight:620;margin:0 0 10px;overflow-wrap:anywhere;letter-spacing:-.015em;max-width:44ch;text-wrap:pretty}
.limitation{margin:0 0 18px;font-size:13px;color:var(--muted);max-width:75ch}
.limitation strong{color:var(--ink);font-weight:600}
.locline{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-bottom:18px}
.loc{background:var(--canvas);border:1px solid var(--line);border-radius:var(--r);padding:10px 12px;user-select:all}
.copy-fallback textarea{display:block;width:100%;margin-top:8px;font-family:var(--mono);font-size:12px;border:1px solid var(--line);border-radius:var(--r);padding:8px;background:var(--canvas);color:var(--ink)}
.plain{list-style:none;margin:0;padding:0}.plain li+li{margin-top:4px}
.rationale{margin-bottom:18px;display:grid;gap:6px}.rationale li{padding-left:18px;position:relative;max-width:78ch}.rationale li::before{content:"";position:absolute;left:2px;top:.6em;width:7px;height:7px;border-radius:2px;background:var(--accent);transform:rotate(45deg)}
.rationale li+li{margin-top:0}
.kv{display:grid;gap:10px;margin:0 0 16px}.kv div{display:grid;grid-template-columns:168px minmax(0,1fr);gap:16px}
.kv dt{color:var(--muted);font-size:13px}.kv dd{margin:0;min-width:0;overflow-wrap:anywhere}
.meta{padding:14px 16px;border-radius:var(--r);background:var(--canvas);border:1px solid var(--line-soft)}
.sensors{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 16px}
.sensor{font-size:12px;border-radius:999px;padding:2px 9px;border:1px solid var(--line);color:var(--muted)}
.sensor.on::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:var(--ok);margin-right:6px;vertical-align:1px}
.sensor.off{border-style:dashed;color:var(--err)}
.block{margin-top:28px}.block h3{font-size:16px;font-weight:620;margin:0 0 10px}
h4{font-size:14px;font-weight:600;margin:22px 0 8px}

/* static source path: drawn as a dashed wireframe because nothing here was observed */
.chain{list-style:none;margin:0;padding:0 0 0 22px;display:grid;gap:10px;position:relative}
.chain::before{content:"";position:absolute;left:7px;top:14px;bottom:14px;border-left:2px dashed var(--line)}
.step{display:grid;grid-template-columns:76px minmax(0,1fr);gap:4px 12px;padding:10px 14px;border:1px dashed var(--line);border-radius:var(--r);position:relative;background:transparent}
.step::before{content:"";position:absolute;left:-20px;top:16px;width:10px;height:10px;border-radius:50%;background:var(--canvas);border:2px solid var(--faint)}
.step-kind{grid-row:span 3;font-size:12px;font-weight:600;color:var(--muted);padding-top:1px}
.step-guard{border-color:color-mix(in srgb,var(--warn) 60%,var(--line))}.step-guard::before{border-color:var(--warn)}.step-guard .step-kind{color:var(--warn)}
.step-sink{border-color:color-mix(in srgb,var(--accent) 65%,var(--line))}.step-sink::before{border-color:var(--accent);background:var(--accent)}.step-sink .step-kind{color:var(--accent)}
.step-stop{opacity:.75}
.step-code{white-space:pre-wrap}
.step-loc{color:var(--muted);font-size:12px}.step-note{font-size:12px;color:var(--muted)}

/* attempts */
.tabs{display:inline-flex;flex-wrap:wrap;gap:4px;margin-bottom:16px;padding:4px;border-radius:calc(var(--r) + 3px);background:var(--canvas);border:1px solid var(--line)}
.tab{font:inherit;font-size:14px;font-weight:500;min-height:44px;padding:0 18px;border:0;border-radius:var(--r-sm);background:transparent;cursor:pointer;color:var(--muted);transition:background .2s var(--ease),color .2s}
.tab:hover{color:var(--ink)}
.tab[aria-selected=true]{background:var(--elev);color:var(--ink);box-shadow:0 1px 0 rgba(255,255,255,.06) inset,0 6px 16px -8px rgba(0,0,0,.7)}
.attempt{animation:enter .35s var(--ease)}
.flags{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 10px}
.flag{font-size:12px;border:1px solid var(--line);border-radius:6px;padding:2px 8px;background:var(--canvas)}
.reasons{font-size:14px;margin-bottom:16px}

/* evidence book: before and after open like two pages */
.shots{display:grid;grid-template-columns:1fr 1fr;gap:18px;perspective:1600px;padding:6px 0 4px}
.shot{margin:0;min-width:0;transform-style:preserve-3d;transition:transform .5s var(--ease)}
.shot:first-child{transform:rotateY(9deg);transform-origin:right center}
.shot:last-child{transform:rotateY(-9deg);transform-origin:left center}
.shots:hover .shot,.shots:focus-within .shot{transform:none}
.shot figcaption{font-size:12px;color:var(--muted);margin-top:8px}
.shot-btn{position:relative;display:block;width:100%;padding:0;border:1px solid var(--line);border-radius:var(--r);overflow:hidden;background:var(--canvas);cursor:zoom-in;min-height:44px;box-shadow:0 30px 50px -30px rgba(0,0,0,.85);transition:box-shadow .3s,border-color .3s}
.shot-btn:hover{border-color:color-mix(in srgb,var(--accent) 60%,var(--line))}
.shot-btn img{display:block;width:100%;height:auto}
.shot-missing{border:1px dashed var(--line);border-radius:var(--r);padding:28px;text-align:center}

/* time ruler: where each recorded event fell relative to the click and the window */
.ruler{position:relative;height:58px;margin:4px 0 12px;border-radius:var(--r);background:var(--canvas);border:1px solid var(--line-soft);overflow:hidden}
.ruler .win{position:absolute;top:0;bottom:0;background:color-mix(in srgb,var(--accent) 9%,transparent);border-left:1px solid color-mix(in srgb,var(--accent) 70%,transparent);border-right:1px dashed color-mix(in srgb,var(--accent) 45%,transparent)}
.ruler .tick{position:absolute;top:14px;width:3px;height:24px;margin-left:-1px;border-radius:2px;background:var(--muted);transform-origin:bottom;animation:tick .6s var(--ease) both;animation-delay:calc(var(--i) * 25ms)}
.ruler .tick.c-error{background:var(--err);height:30px;top:8px}.ruler .tick.c-effect{background:var(--ok)}.ruler .tick.c-activity{background:var(--accent)}.ruler .tick.c-blocked{background:var(--warn)}.ruler .tick.c-noise{opacity:.45}
.ruler .lbl{position:absolute;bottom:3px;font-size:10.5px;color:var(--faint);transform:translateX(-50%);white-space:nowrap}
.ruler .lbl.first{transform:none}.ruler .lbl.last{transform:translateX(-100%)}
@keyframes tick{from{transform:scaleY(0)}}
.timeline{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:var(--r);max-height:360px;overflow:auto;background:var(--canvas)}
.ev{display:grid;grid-template-columns:84px 124px 76px minmax(0,1fr);gap:8px;padding:7px 12px;font-size:13px;border-top:1px solid var(--line-soft)}
.ev:first-child{border-top:0}
.ev-t{color:var(--muted)}
.ev-detail{overflow-wrap:anywhere}.ev-cat{font-size:12px;color:var(--muted)}
.ev-error{background:color-mix(in srgb,var(--err) 9%,transparent)}.ev-error .ev-cat,.ev-error .ev-type{color:var(--err);font-weight:600}
.ev-effect .ev-cat{color:var(--ok)}
.ev-blocked .ev-cat{color:var(--warn);font-weight:600}
.ev-noise{color:var(--muted)}.ph-baseline{opacity:.75}.ph-late{opacity:.55;font-style:italic}
.counts{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;margin:16px 0}
.counts div{border:1px solid var(--line);border-radius:var(--r);padding:10px 12px;background:var(--canvas)}.counts dt{font-size:12px;color:var(--muted)}.counts dd{margin:2px 0 0;font-weight:650;font-family:var(--display);font-size:18px;font-variant-numeric:tabular-nums}
details.reset{border:1px solid var(--line);border-radius:var(--r);padding:0 14px;background:var(--canvas)}
details.reset summary{cursor:pointer;min-height:44px;display:flex;align-items:center;color:var(--muted)}
details.reset[open] summary{color:var(--ink)}
.repro{padding-left:22px;margin:0;display:grid;gap:4px}
.repro li::marker{color:var(--accent);font-family:var(--mono);font-size:13px}

/* ---------- findings ---------- */
.findings-block{margin:0 0 28px}
.findings-block>h3{font-size:18px}
.findings{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(360px,1fr))}
.finding{--c:var(--muted);position:relative;border:1px solid var(--line);border-radius:var(--r-lg);padding:16px 18px 14px 22px;background:var(--surface);min-width:0;box-shadow:var(--lift);overflow:hidden}
.finding::before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--c)}
.finding[data-sev=critical],.finding[data-sev=high]{--c:var(--err)}.finding[data-sev=medium]{--c:var(--warn)}
.finding.suppressed{opacity:.7;border-style:dashed}
.f-top{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:12px}
.rule{font-family:var(--mono);font-weight:700;color:var(--accent);font-size:12.5px}
.sev{border-radius:999px;padding:1px 9px;border:1px solid var(--line);font-weight:600;--c:var(--muted);color:var(--c);background:color-mix(in srgb,var(--c) 12%,transparent);border-color:color-mix(in srgb,var(--c) 35%,transparent)}
.sev-critical,.sev-high{--c:var(--err)}.sev-medium{--c:var(--warn)}.sev-low,.sev-info{--c:var(--muted)}
.conf,.assert{color:var(--muted)}
.f-title{margin:10px 0 6px;overflow-wrap:anywhere;font-size:15.5px}
.f-title a{font-weight:600}
.f-expl{margin:0 0 10px;max-width:80ch;color:color-mix(in srgb,var(--ink) 88%,var(--muted))}
.finding details summary{cursor:pointer;min-height:36px;display:flex;align-items:center;color:var(--accent);font-size:14px}
.finding details[open]{padding-bottom:4px}

/* ---------- footer blocks ---------- */
.foot{background:var(--surface);border:1px solid var(--line);border-radius:var(--r-lg);padding:20px 24px}
.excl{list-style:none;margin:0;padding:0;display:grid;gap:0}
.excl li{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 168px minmax(0,1.4fr);gap:8px 12px;padding:10px 0;border-top:1px solid var(--line-soft)}
.excl li:first-child{border-top:0}.excl-label{font-weight:600;overflow-wrap:anywhere}.excl-reason{font-family:var(--mono);font-size:12px;color:var(--warn)}
.empty-state{background:var(--surface);border:1px dashed var(--line);border-radius:var(--r-lg);padding:40px 24px;text-align:center;margin-bottom:24px}
.empty-state h2{margin:0 0 8px}
main{padding-bottom:56px}
dialog#lightbox{max-width:min(1200px,96vw);max-height:94vh;padding:14px;border:1px solid var(--line);border-radius:var(--r-lg);background:var(--surface);color:var(--ink);box-shadow:0 40px 80px -20px rgba(0,0,0,.8)}
dialog#lightbox[open]{animation:zoom .38s var(--ease)}
@keyframes zoom{from{transform:perspective(1200px) translateZ(-160px) rotateX(10deg);opacity:0}}
dialog#lightbox::backdrop{background:rgba(5,6,8,.72);backdrop-filter:blur(4px)}
dialog#lightbox img{display:block;max-width:100%;max-height:calc(94vh - 100px);margin-top:10px;border-radius:var(--r-sm)}
dialog#lightbox form{display:flex;justify-content:flex-end}

@media (max-width:1080px){.top .wrap{grid-template-columns:1fr}.field{grid-template-rows:auto 220px auto}}
@media (max-width:759px){
  .wrap{padding:0 16px}
  .top .wrap{padding-top:14px;padding-bottom:18px}
  .tools{margin-left:0;width:100%}
  .summary{font-size:21px;max-width:none}
  .stats{width:100%}.stats div{flex:1 1 40%;border-left:0;border-top:1px solid var(--line)}.stats div:nth-child(-n+2){border-top:0}
  .field{display:block}.field-view{perspective:none;overflow:visible}
  .field-stage{position:static;transform:none!important}
  .floor,.focusline{display:none}
  .tiles{display:flex;flex-wrap:wrap;gap:6px;transform-style:flat}.tiles li{flex:1 1 0;min-width:30px}
  .tile{width:100%;height:44px;transform-style:flat}
  .tile .t-front,.tile .t-side{display:none}
  .tile .t-top{transform:none!important;animation:none;inset:auto 0 0 0;height:calc(10px + var(--base) * .5);border-radius:6px 6px 4px 4px}
  .tile:hover,.tile:focus-visible{--h:var(--base)}
  .field-caption{justify-content:flex-start;margin-top:10px}
  .workspace{display:block}
  .list-pane{position:static;max-height:none}
  .detail-pane{display:none}
  body.show-detail .list-pane,body.show-detail .top,body.show-detail .foot,body.show-detail .persistent,body.show-detail .findings-block{display:none}
  body.show-detail .detail-pane{display:block}
  .back{display:inline-flex;gap:6px;font:inherit;font-weight:500;min-height:44px;align-items:center;border:0;background:none;color:var(--accent);padding:0;margin-bottom:8px;cursor:pointer}
  .back svg{width:18px;height:18px}
  .detail{padding:18px}
  .shots{grid-template-columns:1fr}
  .shot:first-child,.shot:last-child{transform:none}
  .kv div{grid-template-columns:1fr;gap:2px}
  .ev{grid-template-columns:72px minmax(0,1fr)}
  .ev-cat{display:none}
  .ev-detail{grid-column:1/-1}
  .excl li{grid-template-columns:1fr}
  .findings{grid-template-columns:1fr}
  .row:hover{transform:none}
}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;animation:none!important;scroll-behavior:auto!important}.field-view:hover .field-stage{transform:translate(-50%,-50%) scale(var(--s)) rotateX(58deg) rotateZ(-40deg)}}
@media print{.tools,.field,.skip{display:none}.list-pane{position:static;max-height:none}}
`
