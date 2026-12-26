export const REPORT_CSS = `
:root{--paper:#F6F7F4;--ink:#172625;--muted:#566563;--panel:#fff;--line:#D9E1DD;--teal:#00665B;--teal-soft:#E3F0EE;--rust:#A13D22;--rust-soft:#F8E6E0;--ochre:#8A5F00;--ochre-soft:#F6ECD2;--radius:12px;
--sans:system-ui,-apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif;--mono:ui-monospace,"Cascadia Mono","SFMono-Regular",Consolas,Menlo,monospace}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.5 var(--sans);overflow-x:hidden}
.mono,code{font-family:var(--mono);font-size:13px;overflow-wrap:anywhere}
.small{font-size:13px}.fine{font-size:12px;color:var(--muted);margin:8px 0 0}.muted{color:var(--muted)}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.skip{position:absolute;left:-999px;top:8px;background:var(--ink);color:#fff;padding:8px 16px;border-radius:8px;z-index:10}.skip:focus{left:8px}
.wrap{max-width:1240px;margin:0 auto;padding:0 24px}
a{color:var(--teal)}
:focus-visible{outline:3px solid var(--teal);outline-offset:2px}
.top{background:var(--panel);border-bottom:1px solid var(--line);padding:16px 0 16px;margin-bottom:24px}
.brandline{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px}
.brand{font-weight:700;letter-spacing:.01em}
.project{font-weight:600}
.fixture-badge{font-size:12px;border:1px solid var(--teal);color:var(--teal);border-radius:999px;padding:2px 10px}
.json{margin-left:auto}
.summary{font-size:18px;margin:16px 0 8px;max-width:72ch}
.stats{display:flex;flex-wrap:wrap;gap:8px 32px;margin:0}
.stats div{min-width:0}.stats dt{font-size:12px;color:var(--muted)}.stats dd{margin:0;font-weight:600}
.btn{font:inherit;font-size:14px;display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink);cursor:pointer;text-decoration:none}
.btn:hover{border-color:var(--teal)}
.callout{border-radius:var(--radius);padding:16px;margin:0 0 24px;border:1px solid var(--line);background:var(--panel)}
.callout-warn{border-color:#E2C677;background:var(--ochre-soft)}
.workspace{display:grid;grid-template-columns:360px minmax(0,1fr);gap:24px;align-items:start}
.list-pane{position:sticky;top:16px;background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:16px;max-height:calc(100vh - 32px);overflow:auto}
.filters{display:flex;gap:8px;margin-bottom:8px}
.filter{flex:1;font:inherit;font-size:14px;min-height:44px;border:1px solid var(--line);background:var(--panel);border-radius:8px;cursor:pointer;color:var(--ink);padding:0 8px}
.filter[aria-pressed=true]{background:var(--teal);border-color:var(--teal);color:#fff}
.filter .count{font-weight:600;margin-left:4px}
.search input{width:100%;font:inherit;min-height:44px;padding:0 12px;border:1px solid var(--line);border-radius:8px;margin-bottom:8px;background:#fff}
.rows{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.row{display:grid;gap:4px;padding:12px;border:1px solid var(--line);border-radius:8px;text-decoration:none;color:var(--ink);min-height:44px}
.row:hover{border-color:var(--teal)}
.row[aria-current=true]{border-color:var(--teal);box-shadow:inset 3px 0 0 var(--teal);background:var(--teal-soft)}
.row-top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}
.row-label{font-weight:600;overflow-wrap:anywhere}
.row-path{color:var(--muted);font-size:12px}
.badge{display:inline-block;white-space:nowrap;font-size:12px;font-weight:600;border-radius:999px;padding:2px 8px;border:1px solid transparent}
.v-error{background:var(--rust-soft);color:var(--rust);border-color:#E7B9AA}
.v-gap{background:#fff;color:var(--ink);border-color:var(--ink)}
.v-inert{background:#EEF1EF;color:var(--ink);border-color:#9AAAA6}
.v-review{background:var(--ochre-soft);color:var(--ochre);border-color:#E2C677}
.v-inconclusive{background:#fff;color:var(--muted);border:1px dashed #9AAAA6}
.v-effect{background:var(--teal-soft);color:var(--teal);border-color:#B5D6D1}
.filtered-empty{padding:16px;text-align:center}
.clean{margin:16px 0 0;color:var(--muted)}
.detail-pane{min-width:0}
.detail{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:24px;min-width:0}
.detail:focus{outline:none}
.back{display:none}
.eyebrow{margin:0 0 8px;display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:13px;color:var(--muted)}
.question{font-size:21px;line-height:1.35;margin:0 0 8px;overflow-wrap:anywhere}
.limitation{margin:0 0 16px;font-size:13px;color:var(--muted);max-width:75ch}
.locline{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin-bottom:16px}
.loc{background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:8px 12px}
.copy-fallback textarea{display:block;width:100%;margin-top:8px;font-family:var(--mono);font-size:12px;border:1px solid var(--line);border-radius:8px;padding:8px}
.plain{list-style:none;margin:0;padding:0}.plain li+li{margin-top:4px}
.rationale{margin-bottom:16px}.rationale li{padding-left:16px;position:relative}.rationale li::before{content:"";position:absolute;left:0;top:.65em;width:6px;height:6px;border-radius:50%;background:var(--teal)}
.kv{display:grid;gap:8px;margin:0 0 16px}.kv div{display:grid;grid-template-columns:160px minmax(0,1fr);gap:16px}
.kv dt{color:var(--muted);font-size:13px}.kv dd{margin:0;min-width:0;overflow-wrap:anywhere}
.sensors{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}
.sensor{font-size:12px;border-radius:999px;padding:2px 8px;border:1px solid var(--line)}
.sensor.off{border-style:dashed;color:var(--rust)}
.block{margin-top:24px}.block h3{font-size:15px;margin:0 0 8px}
h4{font-size:14px;margin:16px 0 8px}
.chain{list-style:none;margin:0;padding:0;display:grid;gap:8px;counter-reset:s}
.step{display:grid;grid-template-columns:72px minmax(0,1fr);gap:4px 12px;padding:8px 12px;border:1px solid var(--line);border-radius:8px;position:relative}
.step+.step::before{content:"";position:absolute;left:44px;top:-9px;height:8px;border-left:2px solid var(--line)}
.step-kind{grid-row:span 3;font-size:12px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.04em;padding-top:2px}
.step-guard{border-color:#E2C677;background:#FFFBF0}.step-sink{border-color:var(--teal)}.step-stop{border-style:dashed}
.step-code{white-space:pre-wrap}
.step-loc{color:var(--muted);font-size:12px}.step-note{font-size:12px;color:var(--muted)}
.tabs{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}
.tab{font:inherit;font-size:14px;min-height:44px;padding:0 16px;border:1px solid var(--line);border-radius:8px;background:var(--panel);cursor:pointer;color:var(--ink)}
.tab[aria-selected=true]{border-color:var(--teal);background:var(--teal-soft);color:var(--teal);font-weight:600}
.flags{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 8px}
.flag{font-size:12px;border:1px solid var(--line);border-radius:6px;padding:2px 8px;background:var(--paper)}
.reasons{font-size:14px;margin-bottom:16px}
.shots{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.shot{margin:0;min-width:0}.shot figcaption{font-size:12px;color:var(--muted);margin-top:4px}
.shot-btn{display:block;width:100%;padding:0;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--paper);cursor:zoom-in;min-height:44px}
.shot-btn img{display:block;width:100%;height:auto}
.shot-missing{border:1px dashed var(--line);border-radius:8px;padding:24px;text-align:center}
.timeline{list-style:none;margin:0;padding:0;border:1px solid var(--line);border-radius:8px;max-height:360px;overflow:auto}
.ev{display:grid;grid-template-columns:84px 120px 72px minmax(0,1fr);gap:8px;padding:6px 12px;font-size:13px;border-top:1px solid #EEF2F0}
.ev:first-child{border-top:0}
.ev-detail{overflow-wrap:anywhere}.ev-cat{font-size:12px;color:var(--muted)}
.ev-error{background:var(--rust-soft)}.ev-error .ev-cat{color:var(--rust);font-weight:600}
.ev-blocked .ev-cat{color:var(--ochre);font-weight:600}
.ev-noise{color:var(--muted)}.ph-baseline{opacity:.8}.ph-late{opacity:.6;font-style:italic}
.counts{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:8px;margin:16px 0}
.counts div{border:1px solid var(--line);border-radius:8px;padding:8px}.counts dt{font-size:12px;color:var(--muted)}.counts dd{margin:0;font-weight:600}
details.reset{border:1px solid var(--line);border-radius:8px;padding:0 12px}
details.reset summary{cursor:pointer;min-height:44px;display:flex;align-items:center}
.repro{padding-left:20px;margin:0}
.foot{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:16px 24px}
.excl{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.excl li{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 160px minmax(0,1.4fr);gap:8px;padding:8px 0;border-top:1px solid #EEF2F0}
.excl li:first-child{border-top:0}.excl-label{font-weight:600;overflow-wrap:anywhere}.excl-reason{font-family:var(--mono);font-size:12px;color:var(--ochre)}
.empty-state{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);padding:32px;text-align:center}
main{padding-bottom:48px}
dialog#lightbox{max-width:min(1200px,96vw);max-height:94vh;padding:16px;border:1px solid var(--line);border-radius:var(--radius)}
dialog#lightbox::backdrop{background:rgba(23,38,37,.6)}
dialog#lightbox img{display:block;max-width:100%;max-height:calc(94vh - 100px);margin-top:8px}
dialog#lightbox form{display:flex;justify-content:flex-end}
@media (max-width:759px){
  .wrap{padding:0 16px}
  .workspace{display:block}
  .list-pane{position:static;max-height:none}
  .detail-pane{display:none}
  body.show-detail .list-pane,body.show-detail .top,body.show-detail .foot,body.show-detail .persistent{display:none}
  body.show-detail .detail-pane{display:block}
  .back{display:inline-flex;font:inherit;min-height:44px;align-items:center;border:0;background:none;color:var(--teal);padding:0;margin-bottom:8px;cursor:pointer}
  .detail{padding:16px}
  .shots{grid-template-columns:1fr}
  .kv div{grid-template-columns:1fr;gap:2px}
  .ev{grid-template-columns:72px minmax(0,1fr)}
  .ev-cat{display:none}
  .ev-detail{grid-column:1/-1}
  .excl li{grid-template-columns:1fr}
  .json{margin-left:0}
  .summary{font-size:16px}
}
@media (prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important;scroll-behavior:auto!important}}

.findings-block{margin-bottom:24px}
.findings{list-style:none;margin:0;padding:0;display:grid;gap:12px}
.finding{border:1px solid var(--line);border-radius:var(--radius);padding:12px 16px;background:var(--panel);min-width:0}
.finding.suppressed{opacity:.7;border-style:dashed}
.f-top{display:flex;flex-wrap:wrap;gap:8px;align-items:center;font-size:12px}
.rule{font-weight:700}
.sev{border-radius:999px;padding:1px 8px;border:1px solid var(--line);font-weight:600}
.sev-critical,.sev-high{background:var(--rust-soft);color:var(--rust);border-color:#E7B9AA}
.sev-medium{background:var(--ochre-soft);color:var(--ochre);border-color:#E2C677}
.sev-low,.sev-info{background:#EEF1EF;color:var(--ink)}
.conf,.assert{color:var(--muted)}
.f-title{margin:8px 0 4px;overflow-wrap:anywhere}
.f-expl{margin:0 0 8px;max-width:80ch}
.finding details summary{cursor:pointer;min-height:32px;display:flex;align-items:center;color:var(--teal)}
`
