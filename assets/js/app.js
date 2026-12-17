(function () {
  "use strict";

  /* หน้า Apps Script: ข้อมูลฝังมากับหน้า · หน้า GitHub Pages: เริ่มว่างแล้วดึงผ่าน API (refreshNow) */
  var IS_GAS = typeof google !== "undefined" && !!google.script && !!google.script.run;
  var API_URL = String(window.KPIWH_API_URL || "").trim();
  var D = window.__BOOT__ || {
    meta: { loading: true, cached: true, cacheAgeSec: 0, elapsedMs: 0, builtAt: "—", year: null, targetPct: null },
    months: [], year: null, incidents: [], typeStats: [], locationStats: [], skuStats: [],
    alloc: null, aging: null, pick: null, stockCtrl: null, warnings: []
  };
  var BOOTED = !!window.__BOOT__;
  var REDUCED = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  var PAL = ["#15803d", "#0d9488", "#b45309", "#c81e1e", "#2563eb", "#7c3aed", "#db2777", "#65a30d", "#ea580c", "#656b73"];
  var ST_CLASS = { "ผ่าน": "pass", "ไม่ผ่าน": "fail", "ต้องตรวจสอบข้อมูล": "review", "รอกรอกสต็อก": "pending", "รอตั้งเป้าหมาย": "notarget", "ไม่มีข้อมูล": "pending" };
  /* กราฟทุกอันเก็บแยกตาม id ของ canvas — เพราะหน้านี้มีกราฟมากกว่า 1 อัน */
  var CHARTS = {};
  /* ตัวกรองถูกผูกเหตุการณ์ครั้งเดียว (renderAll ถูกเรียกซ้ำหลังบันทึก/รีเฟรช) */
  var FILTERS_WIRED = false;
  /* ให้ป้ายบนกราฟใช้ฟอนต์เดียวกับหน้าเว็บ */
  if (typeof Chart !== "undefined") {
    Chart.defaults.font.family = '"Noto Sans Thai","Noto Sans",-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif';
    Chart.defaults.font.size = 11.5;
    Chart.defaults.color = "#656b73";
    Chart.defaults.borderColor = "#e9efeb";
    /* กราฟค่อย ๆ โตขึ้นเมื่อเปิดหน้า (ปิดเมื่อผู้ใช้ตั้งค่าลดการเคลื่อนไหว)
       ⚠ ห้ามแทน Chart.defaults.animation ทั้งก้อนด้วย object ใหม่ — Chart.js ใช้คีย์ของ object นี้
       (type, fn, ...) ตอนสร้างแอนิเมชันสี ถ้าคีย์หายจะ error ใน loop แอนิเมชัน แล้วกราฟทุกอันหลังจากนั้นไม่ถูกวาดเลย
       จึงแก้ทีละค่าแทน */
    if (REDUCED) {
      Chart.defaults.animation = false;
    } else {
      Chart.defaults.animation.duration = 800;
      Chart.defaults.animation.easing = "easeOutQuart";
      /* ไล่แท่ง/จุดทีละตัวจากซ้ายไปขวา ให้กราฟ "โตขึ้น" เป็นลำดับ (เฉพาะครั้งแรกที่วาด) */
      Chart.defaults.animation.delay = function (ctx) {
        return (ctx.type === "data" && ctx.mode === "default")
          ? ctx.dataIndex * 55 + ctx.datasetIndex * 25 : 0;
      };
    }
    Chart.defaults.elements.bar.borderRadius = 5;
    Chart.defaults.elements.line.borderCapStyle = "round";
    Chart.defaults.plugins.tooltip.backgroundColor = "rgba(5,46,22,.94)";
  }

  /* ---------- ตัวเลขนับขึ้น (count-up) ----------
     เดินเฉพาะ text node แรกของ element ที่ขึ้นต้นด้วยตัวเลข เช่น "1,234" "0.512%"
     รักษาจำนวนทศนิยม/คอมมาเดิม และจบที่ข้อความเดิมเป๊ะ */
  var NUM_RE = /^(\s*[<]?)(-?[\d,]*\.?\d+)(.*)$/;
  function countUp(root) {
    if (REDUCED || !root || !window.requestAnimationFrame) return;
    var els = root.querySelectorAll(".hero-num .big, .card .v, .tcard .num, .rk-v, .rk-b > b, .rk-st-n, tr.row-total td.num");
    Array.prototype.forEach.call(els, function (el) {
      var tn = el.firstChild;
      if (!tn || tn.nodeType !== 3) return;
      var final = tn._cuFinal || tn.nodeValue;
      var mm = NUM_RE.exec(final);
      if (!mm) return;
      var raw = mm[2], comma = raw.indexOf(",") >= 0, num = parseFloat(raw.replace(/,/g, ""));
      if (!isFinite(num) || num === 0) return;
      var dot = raw.indexOf("."), dig = dot < 0 ? 0 : raw.length - dot - 1;
      var fmt = function (v) {
        var s = v.toFixed(dig);
        if (comma) { var p = s.split("."); p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ","); s = p.join("."); }
        return mm[1] + s + mm[3];
      };
      tn._cuFinal = final;
      var tok = (tn._cuTok || 0) + 1; tn._cuTok = tok;
      var t0 = performance.now(), dur = 800;
      (function step(now) {
        if (tn._cuTok !== tok) return;
        var k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
        tn.nodeValue = k < 1 ? fmt(num * e) : final;
        if (k < 1) requestAnimationFrame(step);
      })(t0);
    });
  }

  /* แถบโหลดใต้ appbar */
  function setBusy(on) {
    var bar = document.querySelector(".appbar");
    if (bar) bar.classList.toggle("busy", !!on);
  }
  function mountChart(id, cfg, plugins) {
    var el = document.getElementById(id);
    if (!el || typeof Chart === "undefined") return;
    if (CHARTS[id]) { CHARTS[id].destroy(); CHARTS[id] = null; }
    CHARTS[id] = new Chart(el.getContext("2d"), cfg, plugins || []);
  }
  function destroyCharts() {
    Object.keys(CHARTS).forEach(function (k) {
      if (CHARTS[k]) { CHARTS[k].destroy(); CHARTS[k] = null; }
    });
  }

  /* ---------- formatters ---------- */
  function nf(n) { return new Intl.NumberFormat("en-US").format(n); }
  function esc(s) {
    return String(s === null || s === undefined ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function pct(n, d) {
    if (n === null || n === undefined || !isFinite(n)) return "—";
    var dig = (d === undefined ? 3 : d);
    var f = Math.pow(10, dig);
    var r = Math.round(n * f) / f;
    /* ค่าที่ไม่ใช่ศูนย์ แต่ปัดทิ้งจนกลายเป็น 0.000 — ต้องไม่แสดงเป็นศูนย์
       เพราะผู้อ่านจะสรุปผิดว่า "ไม่มีความเสียหาย" ทั้งที่มีอยู่จริง */
    if (r === 0 && n !== 0) return "<" + (1 / f).toFixed(dig) + "%";
    return r.toFixed(dig) + "%";
  }

  /* ---------- เป้าหมาย KPI ----------
     เป้าหมายที่ "ใช้ได้" = ตัวเลขตั้งแต่ 0 ขึ้นไป
     ค่า 0 คือเกณฑ์ที่ใช้ได้จริง (นโยบายไม่ยอมให้เสียหายแม้ 1 ชิ้น) — ความเสียหายใด ๆ จะ "ไม่ผ่าน"
     คืน null เฉพาะเมื่อยังไม่ได้ตั้ง (ว่าง/ข้อความที่อ่านเป็นตัวเลขไม่ได้/ค่าติดลบ) */
  function targetPct() {
    var m = D.meta || {};
    if (m.targetUsable === false) return null;
    var t = m.targetPct;
    if (t === null || t === undefined || !isFinite(t) || t < 0) return null;
    return t;
  }
  function targetText() {
    var t = targetPct();
    return t === null ? "ยังไม่ได้ตั้ง" : pct(t, 3);
  }
  function dateText(dt) {
    if (!dt || !dt.ok) return dt && dt.raw ? esc(dt.raw) : "—";
    return dt.iso.split("-").reverse().join("/") + (dt.ambiguous ? "" : "");
  }
  function qtyText(q) { return (q === null || q === undefined) ? "—" : nf(q); }
  function minusCls(n) { return (typeof n === "number" && n < 0) ? " style='color:var(--fail-ink);font-weight:600'" : ""; }

  /* ---------- header ---------- */
  function isLoading() { return !!(D && D.meta && D.meta.loading); }
  var LOADING_HTML = '<div class="panel load-panel" role="status" aria-live="polite"><span class="load-spin" aria-hidden="true"></span>' +
    "<div><b>กำลังโหลดข้อมูลจาก Google Sheets…</b><br><span class=\"dim\">อ่านทุกไฟล์ KPI ใหม่ · ครั้งแรกหลังอัปเดตระบบอาจใช้เวลา 20–60 วินาที</span></div></div>";

  /* เวลาอ่านข้อมูลแต่ละข้อ (ms) ตอนสร้างข้อมูลชุดนี้ — ใช้หาส่วนที่ช้า */
  function timingsText(t) {
    if (!t) return "";
    var parts = [], tip = [];
    ["kpi1", "kpi2", "kpi3", "kpi4", "kpi5"].forEach(function (k, i) {
      if (t[k] === undefined) return;
      var sec = (t[k] / 1000).toFixed(1);
      parts.push((i + 1) + ":" + sec);
      tip.push("ข้อ " + (i + 1) + " " + sec + " วินาที");
    });
    return parts.length ? ' <span class="dim" title="เวลาอ่านข้อมูลแต่ละข้อ — ' + esc(tip.join(" · ")) + '">(วินาที ' + parts.join(" ") + ")</span>" : "";
  }

  function renderHeader() {
    var m = D.meta || {};
    if (m.loading) {
      document.getElementById("meta").textContent = "กำลังโหลดข้อมูล…";
      document.getElementById("foot").textContent = "";
      return;
    }
    /* ชื่อหัวข้อใหญ่ = ตามเมนูที่เปิดอยู่ (จัดการใน showView) */

    var age = m.cacheAgeSec ? " (แคช " + Math.round(m.cacheAgeSec / 60) + " นาที)" : "";
    document.getElementById("meta").innerHTML =
      "อัปเดตล่าสุด " + esc(m.builtAt || "—") + " · " +
      (m.cached ? "อ่านจากแคช" : "อ่านสดจากชีต") + age +
      (m.elapsedMs ? " · " + m.elapsedMs + " ms" : "") +
      timingsText(m.timingsMs);

    if (m.sheetUrl) {
      document.getElementById("foot").innerHTML =
        "แหล่งข้อมูล: <a href='" + esc(m.sheetUrl) + "' target='_blank' rel='noopener'>" +
        esc(m.spreadsheetName || "Google Sheets") + "</a>";
    } else {
      document.getElementById("foot").textContent = "";
    }
  }

  /* ---------- error + warnings ---------- */
  function renderError() {
    if (!D.error) { document.getElementById("error").innerHTML = ""; return; }
    var hint = D.errorKind === "load"
      ? "ตรวจสัญญาณอินเทอร์เน็ต แล้วกดลองใหม่ ถ้ายังไม่ได้ให้แจ้งผู้ดูแลระบบ"
      : "ตรวจสอบว่าไฟล์ Google Sheets มีแท็บชื่อ <b>KPI เสียหาย WH</b> และสคริปต์ได้รับสิทธิ์เข้าถึงไฟล์";
    document.getElementById("error").innerHTML =
      '<div class="err-box" role="alert"><h3>ไม่สามารถโหลดข้อมูลได้</h3><code>' + esc(D.error) +
      '</code><div style="margin-top:8px;font-size:12.5px">' + hint + '</div>' +
      '<button type="button" class="btn" id="btnRetryLoad" style="margin-top:12px">ลองใหม่</button></div>';
    document.getElementById("btnRetryLoad").addEventListener("click", function () {
      var r = document.getElementById("btnRefresh");
      if (r && !r.disabled) r.click();
    });
  }

  function renderWarnings() {
    var w = D.warnings || [];
    var ico = { error: "!", warn: "!", info: "i" };
    document.getElementById("warnings").innerHTML = w.map(function (x) {
      return '<div class="alert ' + esc(x.level) + '"><span class="ico">' + ico[x.level] +
        '</span><span class="body">' + esc(x.message) +
        '<span class="code">' + esc(x.code) + "</span></span></div>";
    }).join("");
  }

  /* ---------- ข้อ 2: DAT การจัดสินค้า ---------- */
  var CH_COLORS = ["#15803d", "#0d9488", "#b45309", "#2563eb", "#7c3aed", "#c81e1e", "#656b73"];

  function A() {
    return D.alloc || { ok: false, months: [], channels: [], causeList: [], availableYears: [] };
  }

  /** ชื่อแท็บที่ต้อง import — ยอมให้ชื่อย่อไว้กรณี payload ไม่มี alloc เลย */
  function allocSheetName() {
    return (D.alloc && D.alloc.sheetName) || "ข้อมูลการจัดสินค้า";
  }

  /** จำนวนเดือนที่นำไปคิดค่าเฉลี่ย (ข้อ 2 นับเฉพาะ FG) */
  function allocMonthsCounted(a) {
    return a.stats.FG.monthsCounted || 0;
  }

  /** หัวตาราง + เนื้อหาตารางรายเดือน × ช่องทาง */
  function allocChannelTable(a, st) {
    if (!a.months.length) return "";
    var chs = a.channels;
    var head = '<th>เดือน</th>' +
      chs.map(function (c) { return '<th class="num">' + esc(c) + "</th>"; }).join("") +
      '<th class="num">รวม ' + st + "</th>";

    var body = a.months.map(function (mo) {
      var d = mo[st];
      var cells = chs.map(function (c) {
        var v = d.cells[c] || 0;
        return '<td class="num' + (v ? "" : " zero") + '">' + (v ? nf(v) : "·") + "</td>";
      }).join("");
      return '<tr' + (mo.partial ? ' class="row-partial"' : "") + ">" +
        "<td>" + esc(mo.label) +
          (mo.partial ? '<span class="badge-part">ไม่ครบเดือน</span>' : "") + "</td>" +
        cells + '<td class="num"><b>' + nf(d.total) + "</b></td></tr>";
    }).join("");

    var colTot = chs.map(function (c) {
      var s = 0;
      a.months.forEach(function (mo) { s += mo[st].cells[c] || 0; });
      return '<td class="num">' + (s ? nf(s) : "·") + "</td>";
    }).join("");
    var grand = a.lateByStatus[st] || 0;
    var foot = '<tr class="row-total"><td>รวมทั้งปี</td>' + colTot +
      '<td class="num">' + nf(grand) + "</td></tr>";

    return tbl(st + " — จำนวนรายการที่ DAT > 2 วัน แยกเดือนและช่องทาง", head, body, foot);
  }

  /** หัวตาราง + เนื้อหาตารางรายเดือน × สาเหตุ */
  function allocCauseTable(a, st) {
    if (!a.months.length || !a.causeList.length) return "";
    var cs = a.causeList;
    var head = "<th>เดือน</th>" +
      cs.map(function (c) { return '<th class="num">' + esc(c) + "</th>"; }).join("") +
      '<th class="num">รวม ' + st + "</th>";

    var body = a.months.map(function (mo) {
      var d = mo[st];
      var cells = cs.map(function (c) {
        var v = d.causes[c] || 0;
        return '<td class="num' + (v ? "" : " zero") + '">' + (v ? nf(v) : "·") + "</td>";
      }).join("");
      return '<tr' + (mo.partial ? ' class="row-partial"' : "") + ">" +
        "<td>" + esc(mo.label) +
          (mo.partial ? '<span class="badge-part">ไม่ครบเดือน</span>' : "") + "</td>" +
        cells + '<td class="num"><b>' + nf(d.total) + "</b></td></tr>";
    }).join("");

    var sums = cs.map(function (c) {
      var s = 0;
      a.months.forEach(function (mo) { s += mo[st].causes[c] || 0; });
      return s;
    });
    var colTot = sums.map(function (s) {
      return '<td class="num">' + (s ? nf(s) : "·") + "</td>";
    }).join("");
    var grand = a.lateByStatus[st] || 0;
    var foot = '<tr class="row-total"><td>รวมทั้งปี</td>' + colTot +
      '<td class="num">' + nf(grand) + "</td></tr>" +
      '<tr class="row-pct"><td>สัดส่วน %</td>' +
      sums.map(function (s) {
        return '<td class="num">' + (grand && s ? (s / grand * 100).toFixed(1) + "%" : "·") + "</td>";
      }).join("") +
      '<td class="num">' + (grand ? "100%" : "·") + "</td></tr>";

    return tbl(st + " — สาเหตุ DAT > 2 วัน แยกรายเดือน", head, body, foot);
  }

  /** ตารางอันดับสาเหตุ */
  function allocRankTable(a, st) {
    var rows = a.causeRank[st] || [];
    if (!rows.length) return "";
    var body = rows.map(function (r, i) {
      return "<tr>" +
        '<td class="num dim">' + (i + 1) + "</td>" +
        '<td>' + esc(r.cause) + "</td>" +
        '<td class="num"><b>' + nf(r.count) + "</b></td>" +
        '<td class="num">' + pct(r.pct, 1) + "</td>" +
        '<td class="num">' + (r.datAvg === null ? "—" : nf(Math.round(r.datAvg * 10) / 10)) + "</td>" +
        '<td class="num">' + nf(r.datMax) + "</td>" +
        '<td class="num">' + nf(r.months) + "</td></tr>";
    }).join("");

    var head = '<th class="num">#</th><th>สาเหตุ</th><th class="num">จำนวน</th>' +
      '<th class="num">คิดเป็น</th><th class="num">DAT เฉลี่ย</th>' +
      '<th class="num">DAT สูงสุด</th><th class="num">พบเดือน</th>';
    return tbl(st + " — ตารางอันดับสาเหตุ DAT > 2 วัน", head, body, "");
  }

  /* ลำดับคอลัมน์สาเหตุตามที่ผู้ใช้กำหนด (ชื่อเดียวกับชีท) */
  var ALLOC_CAUSE_COLS = [
    "ส่งเบิกล่าช้า", "รอประกอบ", "สินค้าไม่เพียงพอ", "พนักงานเบิกช้า",
    "รอรอบขนส่ง", "ส่งพ่นสี", "ติดวันหยุด", "รอแก้ไขเอกสาร",
    "รอตรวจสอบเครดิต", "รอทำซื้อขาย", "รอรับรถ"
  ];

  /** คอลัมน์ที่ใช้จริง = ลำดับที่กำหนด + สาเหตุใหม่ที่พบในข้อมูล (กันยอดรวมไม่ตรง) */
  function allocCauseCols(a) {
    var cols = ALLOC_CAUSE_COLS.slice();
    (a.causeList || []).forEach(function (c) {
      if (cols.indexOf(c) < 0) cols.push(c);
    });
    return cols;
  }

  /** ตาราง ช่องทาง × สาเหตุ (รายปี) ของสถานะ FG */
  function channelCauseTable(a, st) {
    var data = a.byChannelCause && a.byChannelCause[st];
    var grand = a.lateByStatus[st] || 0;
    if (!data || !grand) return "";

    var cols = allocCauseCols(a);
    var order = {};
    a.channels.forEach(function (c, i) { order[c] = i; });

    function rowTotal(ch) {
      return cols.reduce(function (s, c) { return s + (data[ch][c] || 0); }, 0);
    }

    /* แถว = ช่องทางที่มียอด > 0 เรียงมาก→น้อย (เสมอ: ตามลำดับช่องทางเดิม) */
    var rows = Object.keys(data).filter(function (ch) { return rowTotal(ch) > 0; })
      .sort(function (x, y) {
        var tx = rowTotal(x), ty = rowTotal(y);
        if (ty !== tx) return ty - tx;
        return (order[x] === undefined ? 99 : order[x]) - (order[y] === undefined ? 99 : order[y]);
      });

    var head = "<th>ช่องทาง</th>" +
      cols.map(function (c) { return '<th class="num">' + esc(c) + "</th>"; }).join("") +
      '<th class="num">รวมปัญหา</th><th>ปัญหาสูงสุด</th><th class="num">สัดส่วนอันดับ</th>';

    var body = rows.map(function (ch, i) {
      var total = 0, top = null, topIdx = -1;
      var cells = cols.map(function (c, ci) {
        var v = data[ch][c] || 0;
        total += v;
        /* เสมอ → หมวดที่มาก่อนในลำดับคอลัมน์ชนะ (ไม่แทนที่เมื่อค่าเท่ากัน) */
        if (top === null || v > top) { top = v; topIdx = ci; }
        return '<td class="num' + (v ? "" : " zero") + '">' + (v ? nf(v) : "·") + "</td>";
      }).join("");
      var topTxt = top === null ? "—" : esc(cols[topIdx]) + " (" + nf(top) + ")";
      return "<tr><td><b>" + esc(ch) + "</b></td>" + cells +
        '<td class="num"><b>' + nf(total) + "</b></td>" +
        "<td>" + topTxt + "</td>" +
        '<td class="num">' + pct((total / grand) * 100, 1) +
        ' <span class="dim">(#' + (i + 1) + ")</span></td></tr>";
    }).join("");

    var foot = '<tr class="row-total"><td>รวมทั้งปี</td>' +
      cols.map(function (c) {
        var s = rows.reduce(function (acc, ch) { return acc + (data[ch][c] || 0); }, 0);
        return '<td class="num">' + (s ? nf(s) : "·") + "</td>";
      }).join("") + '<td class="num">' + nf(grand) + "</td>" +
      '<td>—</td><td class="num">100%</td></tr>';

    return tbl(st + " — ปัญหาตามช่องทางขาย (DAT > 2 วัน)", head, body, foot, {
      cls: "tbl-sticky",
      note: "1 แถว = 1 ช่องทาง · ปี " + esc(a.year) +
            " · ฐาน 100% ของ " + st + " (" + nf(grand) + " รายการ)"
    });
  }

  /** ตารางรายเดือน (FG): เดือน × สาเหตุ — แทนกราฟแท่งซ้อนเดิม */
  function allocMonthCauseTable(a) {
    var cols = allocCauseCols(a);
    var grand = a.lateByStatus.FG || 0;
    if (!a.months.length || !grand) return "";

    /* สาเหตุของ FG ต่อเดือน (สาเหตุที่หายไปในเดือนนั้น = 0) */
    var perMonth = a.months.map(function (mo) {
      var cc = {};
      var src = (mo.FG && mo.FG.causes) || {};
      Object.keys(src).forEach(function (k) { cc[k] = src[k] || 0; });
      return cc;
    });

    var head = "<th>เดือน</th>" +
      cols.map(function (c) { return '<th class="num">' + esc(c) + "</th>"; }).join("") +
      '<th class="num">รวม</th>' +
      '<th class="num">FG ทั้งหมด</th><th class="num">% ทันเวลา</th>';

    /* % ทันเวลาของเดือน = (FG ทั้งหมด − ช้า) ÷ FG ทั้งหมดของเดือน · ป้ายสีเทียบเป้า (ไม่ต่ำกว่า = ผ่าน) */
    var tgt2 = allocTarget();
    function rateCell(late, all) {
      if (!all) return '<td class="num zero">·</td>';
      var r = (all - late) / all * 100, st = dashRateState(r, tgt2);
      return '<td class="num"><span class="pill ' + (st === "none" ? "pending" : st) + '">' + pct(r, 1) + "</span></td>";
    }

    var body = a.months.map(function (mo, i) {
      var cc = perMonth[i], total = 0;
      var cells = cols.map(function (c) {
        var v = cc[c] || 0;
        total += v;
        return '<td class="num' + (v ? "" : " zero") + '">' + (v ? nf(v) : "·") + "</td>";
      }).join("");
      return "<tr" + (mo.partial ? ' class="row-partial"' : "") + "><td>" + esc(mo.label) +
        (mo.partial ? '<span class="badge-part">ไม่ครบเดือน</span>' : "") + "</td>" +
        cells + '<td class="num"><b>' + nf(total) + "</b></td>" +
        '<td class="num">' + nf(mo.totalRows || 0) + "</td>" + rateCell(total, mo.totalRows || 0) + "</tr>";
    }).join("");

    var foot = '<tr class="row-total"><td>รวมทั้งปี</td>' +
      cols.map(function (c) {
        var s = 0;
        perMonth.forEach(function (cc) { s += cc[c] || 0; });
        return '<td class="num">' + (s ? nf(s) : "·") + "</td>";
      }).join("") + '<td class="num">' + nf(grand) + "</td>" +
      '<td class="num">' + nf(allocBase(a)) + "</td>" + rateCell(grand, allocBase(a)) + "</tr>";

    return tbl("ปัญหา DAT > 2 วัน แยกตามเดือน (อิง Posting Date)", head, body, foot, {
      cls: "tbl-sticky",
      note: "1 แถว = 1 เดือน · เฉพาะ FG · ปี " + esc(a.year) +
            " (" + nf(grand) + " รายการช้า) · % ทันเวลา = (FG ทั้งหมด − รวม) ÷ FG ทั้งหมด · เป้า ≥ " + pct(tgt2, 1)
    });
  }

  /** ตารางแนวโน้มรายเดือนของช่องทางหนึ่ง: เดือน × สาเหตุ + ปัญหาสูงสุด + สัดส่วนอันดับ */
  function allocTrendTable(a, st, ch) {
    var cols = allocCauseCols(a);
    if (!a.months.length) return "";

    var rows = a.months.map(function (mo) {
      var cc = (mo[st] && mo[st].channelCauses && mo[st].channelCauses[ch]) || {};
      var total = 0, top = 0, topIdx = -1;
      var vals = cols.map(function (c, ci) {
        var v = cc[c] || 0;
        total += v;
        /* เสมอ → คอลัมน์ที่มาก่อนชนะ (ตามลำดับคอลัมน์ที่กำหนด) */
        if (v > top) { top = v; topIdx = ci; }
        return v;
      });
      return { mo: mo, vals: vals, total: total, top: top, topIdx: topIdx };
    });
    var year = rows.reduce(function (s, r) { return s + r.total; }, 0);
    if (!year) return "";   // ไม่มีข้อมูลทั้งปี → ซ่อนบล็อก (เหมือนตารางรายปีที่ซ่อนช่องทางยอด 0)

    /* อันดับของเดือน: ยอดมาก→น้อย · เสมอ → เดือนที่มาก่อน (เรียงตามเวลา) */
    var order = rows.map(function (r, i) { return i; });
    order.sort(function (x, y) {
      return (rows[y].total - rows[x].total) || (x - y);
    });
    var rank = {};
    order.forEach(function (ri, k) { rank[ri] = k + 1; });

    var head = "<th>เดือน</th>" +
      cols.map(function (c) { return '<th class="num">' + esc(c) + "</th>"; }).join("") +
      '<th class="num">รวมปัญหา</th><th>ปัญหาสูงสุด</th><th class="num">สัดส่วนอันดับ</th>';

    var body = rows.map(function (r, i) {
      var cells = r.vals.map(function (v) {
        return '<td class="num' + (v ? "" : " zero") + '">' + (v ? nf(v) : "·") + "</td>";
      }).join("");
      var topTxt = r.total ? esc(cols[r.topIdx]) + " (" + nf(r.top) + ")" : "—";
      return "<tr" + (r.mo.partial ? ' class="row-partial"' : "") + "><td>" + esc(r.mo.label) +
        (r.mo.partial ? '<span class="badge-part">ไม่ครบเดือน</span>' : "") + "</td>" +
        cells + '<td class="num"><b>' + nf(r.total) + "</b></td>" +
        "<td>" + topTxt + "</td>" +
        '<td class="num">' + pct((r.total / year) * 100, 1) +
        ' <span class="dim">(#' + rank[i] + ")</span></td></tr>";
    }).join("");

    var footVals = cols.map(function (c, ci) {
      var s = 0;
      rows.forEach(function (r) { s += r.vals[ci]; });
      return s;
    });
    var topI = -1, topMax = 0;
    footVals.forEach(function (v, ci) { if (v > topMax) { topMax = v; topI = ci; } });
    var foot = '<tr class="row-total"><td>รวมทั้งปี</td>' +
      footVals.map(function (v) { return '<td class="num">' + (v ? nf(v) : "·") + "</td>"; }).join("") +
      '<td class="num">' + nf(year) + "</td>" +
      "<td>" + (topI < 0 ? "—" : esc(cols[topI]) + " (" + nf(topMax) + ")") + "</td>" +
      '<td class="num">100%</td></tr>';

    return tbl(st + " — แนวโน้มปัญหารายเดือน ช่องทาง " + ch + " (อิง Posting Date)",
      head, body, foot, {
        cls: "tbl-sticky",
        note: "1 แถว = 1 เดือน · เฉพาะช่องทาง " + esc(ch) + " · ปี " + esc(a.year) +
              " (" + nf(year) + " รายการ) · สัดส่วนคิดจากยอดทั้งปีของช่องทางนี้"
      });
  }

  /** ห่อตารางใน panel มาตรฐานของหน้า (opts: note = ข้อความกำกับ, cls = class ของ <table>) */
  function tbl(title, head, body, foot, opts) {
    opts = opts || {};
    var note = opts.note !== undefined
      ? opts.note
      : "1 แถว = 1 เดือน · ยอดรวมทุกช่องทางเท่ากับยอดรวมของเดือนเสมอ";
    return '<div class="alloc-sub"><div class="sec-title"><h2>' + esc(title) + "</h2>" +
      (note ? "<span>" + note + "</span>" : "") + "</div>" +
      '<div class="tbl-scroll"><table' + (opts.cls ? ' class="' + opts.cls + '"' : "") +
      '><thead><tr>' + head + "</tr></thead><tbody>" + body + "</tbody>" +
      (foot ? "<tfoot>" + foot + "</tfoot>" : "") + "</table></div></div>";
  }

  /** เนื้อหาทั้งหมดของบล็อกข้อ 2 */
  function allocBody() {
    var a = A();
    if (!a.ok) {
      var sh = esc(allocSheetName());
      var why;
      if (a.availableYears && a.availableYears.length) {
        why = "แท็บ \"" + sh + "\" ยังไม่มีข้อมูลปี " + esc(a.year) +
              " (ปีที่มีข้อมูล: " + esc(a.availableYears.join(", ")) +
              ") — ตั้ง \"ปีรายงาน\" ในชีต KPI เสียหาย WH แถว 3 ให้ตรงกับปีที่ต้องการ";
      } else {
        why = "ยังไม่มีข้อมูล DAT การจัดสินค้า — กรุณา import ไฟล์ CSV เข้าเป็นแท็บชื่อ \"" +
              sh + "\" ในไฟล์นี้ (ชื่อแท็บต้องตรงตามนี้เป๊ะ)";
      }
      return '<div class="alloc-sub"><div class="empty">' + why + "</div></div>";
    }

    var partial = a.months.filter(function (m) { return m.partial; });
    var hint = "นับเฉพาะ <b>FG</b> ที่ <b>DAT มากกว่า 2 วัน</b> จาก " + nf(a.rowCount) + " รายการ FG ในปี " +
      a.year + " · ช่องทางที่ไม่อยู่ในรายการหลักถูกรวมในคอลัมน์ <b>อื่นๆ</b>" +
      (partial.length
        ? " · <b>" + partial.map(function (m) { return esc(m.label) + " " + esc(m.partialNote); }).join(", ") +
          "</b> จึงไม่ถูกนำไปคิดค่าเฉลี่ยต่อเดือน"
        : "");
    if (!a.months.length) {
      return '<div class="alloc-sub"><p class="tbl-hint">' + hint + "</p></div>";
    }

    return '<p class="tbl-hint" style="margin:10px 0 0">' + hint + "</p>" +
      allocChannelTable(a, "FG") +
      '<div class="alloc-sub"><div class="sec-title"><h2>ภาพรวมตามช่องทาง</h2>' +
        "<span>แท่งซ้อนสี = จำนวนรายการ FG ที่ DAT &gt; 2 วัน</span></div>" +
        '<div class="chart-box tall"><canvas id="allocChannelChart"></canvas></div></div>' +
      allocCauseTable(a, "FG") +
      '<div class="alloc-sub"><div class="sec-title"><h2>อันดับสาเหตุ</h2>' +
        "<span>เฉพาะ FG · ปี " + esc(a.year) + "</span></div>" +
        '<div class="chart-box tall"><canvas id="allocCauseChart"></canvas></div></div>' +
      allocRankTable(a, "FG") +
      channelCauseTable(a, "FG") +
      allocMonthCauseTable(a) +
      allocTrendTable(a, "FG", "MT(HP)") +
      allocTrendTable(a, "FG", "MT(SC)");
  }

  /* ---------- KPI blocks (ข้อ 1, ข้อ 2, ...) ----------
     เพิ่มข้อใหม่ = เพิ่ม object หนึ่งตัวใน KPI_BLOCKS ไม่ต้องแก้ markup */
  var KPI_BLOCKS = [
    {
      no: 1,
      title: "KPI เสียหาย WH",
      fullId: "kpiBlocks1",
      note: "2 ชีต",
      metrics: [
        {
          k: "เสียหายสะสม (ชิ้น)",
          support: true,
          v: function (y) { return nf(y.totalDamage); },
          d: function (y, m, n) { return "ผลรวมเสียหายรวมทั้ง " + n + " เดือน"; }
        },
        {
          k: "สต็อกสิ้นเดือนเฉลี่ย (ชิ้น)",
          support: true,
          v: function (y) { return y.avgStockPositive === null ? "—" : nf(Math.round(y.avgStockPositive)); },
          d: function (y) { return esc(y.avgStockBasis || ""); }
        },
        {
          k: "KPI ทั้งปี", accent: true, hero: true,
          v: function (y) { return pct(y.kpi, 4); },
          d: function (y) { return esc(y.statusReason || ""); }
        },
        {
          k: "เดือนที่มีความเสียหาย", raw: true,
          support: true,
          v: function (y, m, n) { return nf(y.monthsWithDamage) + '<span class="of"> / ' + n + "</span>"; },
          d: function (y, m, n) {
            return "นับจาก " + n + " เดือน · เฉลี่ยใช้ " + nf(y.monthsPositiveStock) + " เดือนที่สต็อก > 0";
          }
        }
      ]
    },
    {
      no: 2,
      title: "DAT การจัดสินค้า",
      fullId: "kpiBlocks2",
      note: "DAT > 2 วัน",
      /* ปุ่มลัดไปแท็บ "ข้อมูลการจัดสินค้า" (URL จาก Code.gs → meta.allocSheetUrl) */
      link: function () { return (D.meta && D.meta.allocSheetUrl) || ""; },
      linkLabel: "เปิดชีต ข้อมูลการจัดสินค้า",
      cfgAct: "alloc-cfg",
      metrics: [
        {
          /* KPI ข้อ 2 = % ทันเวลา (FG ที่ DAT ≤ 2 วัน ÷ FG ทั้งหมดของปี) เทียบเป้า ≥ allocTarget() — ยิ่งสูงยิ่งดี */
          k: "% ทันเวลา DAT ≤ 2 วัน (KPI)", raw: true, accent: true,
          v: function () {
            var a = A(); if (!a.ok) return "—";
            var r = allocOnTimeRate(a), st = dashRateState(r, allocTarget());
            return esc(pct(r, 1)) + (st === "none" ? "" : ' <span class="pill ' + st + '">' + (st === "pass" ? "ผ่าน" : "ไม่ผ่าน") + "</span>");
          },
          d: function () {
            var a = A(); if (!a.ok) return "";
            return "เป้า ≥ " + pct(allocTarget(), 1) + " · ทันเวลา " + nf(allocBase(a) - a.lateCount) + " จาก " + nf(allocBase(a)) + " รายการ FG (ช้า " + nf(a.lateCount) + ")";
          }
        },
        {
          k: "เฉลี่ยต่อเดือน (FG)", raw: true,
          v: function () {
            var a = A(); if (!a.ok) return "—";
            var nM = allocMonthsCounted(a);
            if (!nM) return "—";
            var sum = a.stats.FG.lateComplete;
            return nf(Math.round(sum / nM)) +
              '<span class="of"> / ' + nM + " เดือน</span>";
          },
          d: function () {
            var a = A(); if (!a.ok) return "";
            var nM = allocMonthsCounted(a);
            if (!nM) return "ไม่มีเดือนที่ข้อมูลครบ";
            return "เฉพาะ " + nM + " เดือนที่ข้อมูลครบ · ไม่รวมเดือนที่ยังไม่จบ";
          }
        },
        {
          k: "ช่องทางที่ช้าที่สุด",
          v: function () {
            var a = A(); if (!a.ok || !a.stats.FG.topChannel) return "—";
            return a.stats.FG.topChannel.channel;
          },
          d: function () {
            var a = A(); if (!a.ok || !a.stats.FG.topChannel) return "";
            return "FG " + nf(a.stats.FG.topChannel.count) + " รายการ";
          }
        },
        {
          k: "สาเหตุอันดับ 1",
          v: function () {
            var a = A(); if (!a.ok || !a.stats.FG.topCause) return "—";
            return a.stats.FG.topCause.cause;
          },
          d: function () {
            var a = A(); if (!a.ok || !a.stats.FG.topCause) return "";
            return "FG " + nf(a.stats.FG.topCause.count) + " รายการ (" + pct(a.stats.FG.topCause.pct, 1) + ")";
          }
        }
      ],
      body: function () { return allocBody(); }
    },
    {
      no: 3,
      title: "KPI ส่งเบิกสินค้า (ไม่มีสินค้า / ส่งพ่นสี)",
      fullId: "kpiBlocks3",
      note: "จากไฟล์สถานะการส่งเบิกสินค้า",
      noCards: true,
      metrics: [
        {
          k: "อัตราผ่าน KPI ส่งเบิกสินค้า", accent: true, support: true,
          v: function () {
            var p = PICK();
            if (!p || !p.ok) return "—";
            var s = pickStats(p.rows || [], pickAllBase());
            return s.rate === null ? "—" : pct(s.rate, 1);
          },
          d: function () {
            var p = PICK();
            if (!p || !p.ok) return "เปิดไฟล์สถานะการส่งเบิกสินค้าไม่ได้";
            var s = pickStats(p.rows || [], pickAllBase());
            return "ไม่มีสินค้า ไม่ผ่าน " + nf(s.k.nostock.fail) +
              " · ส่งพ่นสี ไม่ผ่าน " + nf(s.k.paint.fail) +
              " · จากทั้งหมด " + nf(s.base) + " รายการ";
          }
        }
      ],
      body: function () { return pickBody(); }
    },
    {
      no: 4,
      title: "KPI ติดตามรายการรอรถซ่อม",
      fullId: "kpiBlocks4",
      note: "จากไฟล์บันทึกรายการรถรอซ่อม",
      /* หน้าข้อ 4 มีชุดการ์ดของตัวเองใน Dashboard (agingBody) — metrics ใช้กับการ์ดหน้าแรกเท่านั้น */
      noCards: true,
      metrics: [
        {
          k: "อัตราผ่าน KPI รถรอซ่อม", accent: true, support: true,
          v: function () {
            var a = AGING();
            if (!a || !a.ok) return "—";
            var s = repairStats(a.rows || []);
            return s.rate === null ? "—" : pct(s.rate, 1);
          },
          d: function () {
            var a = AGING();
            if (!a || !a.ok) return "เปิดไฟล์บันทึกรายการรถรอซ่อมไม่ได้";
            var s = repairStats(a.rows || []);
            return "ไม่ผ่าน " + nf(s.fail) + " จากรถเข้า " + nf(s.base) + " คัน (ค้างเกิน " + nf(s.failOpen) + ")";
          }
        }
      ],
      body: function () { return agingBody(); }
    },
    {
      no: 5,
      title: "KPI Stock Control",
      fullId: "kpiBlocks5",
      note: "อัตราของขาด",
      metrics: [
        {
          k: "อัตราของขาด YTD", accent: true, support: true,
          v: function () {
            var s = STOCKCTRL();
            return (s && s.totals) ? pct(s.totals.kpi, 2) : "—";
          },
          d: function () {
            var s = STOCKCTRL();
            if (!s || !s.ok) return "ยังไม่มีแท็บ “KPI Stock Control”";
            var t = s.totals || {};
            if (!t.issued) return "ยังไม่มีข้อมูลเดือนนี้ในปี " + esc(String(s.year || "—"));
            return "เบิกทั้งหมด " + nf(t.issued) + " · ไม่มีสินค้าส่ง " + nf(t.short) +
              " · เป้าหมาย " + pct(t.target, 1);
          }
        }
      ],
      body: function () { return stockCtrlBody(); }
    }
  ];

  /* =====================================================================
     ข้อ 4 — KPI งานซ่อม จากไฟล์บันทึกรายการรถรอซ่อม (หน้าจอ)
     ===================================================================== */

  function AGING() { return D.aging || null; }
  function STOCKCTRL() { return D.stockCtrl || null; }

  function agingTarget() {
    var a = AGING();
    if (!a || a.target === null || a.target === undefined || !isFinite(a.target)) return null;
    return a.target;
  }
  function repairKpiDays() { var a = AGING(); return (a && a.kpiDays) || 7; }
  function repairNearDays() { var a = AGING(); return (a && a.nearDays) || 5; }

  /* ---------- วันทำการ ----------
     เริ่มนับวันถัดจาก Date in เป็นวันที่ 1 · ไม่นับเสาร์-อาทิตย์และวันหยุด (REPAIR_HOLIDAYS)
     ตัวอย่าง: 20/10 (อ.) → 27/10 (อ.) = 21, 22, 23, 26, 27 = 5 วันทำการ */
  var DAY_MS = 86400000;
  function isoUTC(iso) {
    var p = String(iso || "").split("-");
    return p.length === 3 ? Date.UTC(+p[0], +p[1] - 1, +p[2]) : null;
  }
  function utcIso(t) { return new Date(t).toISOString().slice(0, 10); }
  function bizDaysBetween(fromIso, toIso, hol) {
    var a = isoUTC(fromIso), b = isoUTC(toIso);
    if (a === null || b === null) return null;
    var n = 0;
    for (var t = a + DAY_MS; t <= b; t += DAY_MS) {
      var wd = new Date(t).getUTCDay();
      if (wd === 0 || wd === 6) continue;
      if (hol[utcIso(t)]) continue;
      n++;
    }
    return n;
  }
  /* "วันนี้" ตามเวลาไทย (UTC+7) ของเครื่องผู้ใช้ — งานที่ยังไม่ปิดจึงนับเพิ่มทุกวันทำการ
     แม้หน้าเปิดจากแคชของเมื่อวาน */
  function repairTodayIso() {
    return new Date(Date.now() + 7 * 3600000).toISOString().slice(0, 10);
  }

  /* ---------- สรุปตัวเลขทั้งหมดของข้อ 4 จากชุดแถว (ใช้ทั้งหน้าข้อ 4 และการ์ดหน้าแรก) ----------
     กติกา (ตกลงกับผู้ใช้ 14/11/2569):
     ฐาน 100% = รถที่รับเข้าทั้งหมด (มี Date in) ยกเว้น "ปิดแล้วแต่ไม่มีวันที่จบ" (noEnd — แสดงแยก)
     ไม่ผ่าน = ปิดเกิน K วันทำการ (failClosed) หรือ ยังไม่ปิดแต่ค้างเกิน K ณ วันที่นับ (failOpen = overdue)
     รอ = ยังไม่ปิดและยังไม่เกิน K → อยู่ในฐาน ไม่นับไม่ผ่าน · อัตราผ่าน = (ฐาน − ไม่ผ่าน) ÷ ฐาน
     asOf = "วันนี้" ของรถที่ยังไม่ปิด (ไม่ส่ง = วันนี้จริง — ใช้ส่งค่าในเทสเท่านั้น) · ตัวกรองวันที่ของหน้าข้อ 4 แค่เลือกรถ ไม่เปลี่ยนวันที่นับ */
  function repairStats(rows, asOf) {
    var a = AGING() || {};
    var K = repairKpiDays(), N = repairNearDays();
    var hol = {};
    (a.holidays || []).forEach(function (h) { hol[h] = true; });
    var at = asOf || repairTodayIso();

    var s = {
      total: rows.length, open: 0, closed: 0, asOf: at,
      overdue: 0, near: 0, within: 0, noDays: 0,
      base: 0, pass: 0, fail: 0, failClosed: 0, failOpen: 0, wait: 0,
      noEnd: 0, measured: 0, daySum: 0,
      rate: null, avg: null,
      buckets: [0, 0, 0, 0], byStatus: [], months: []
    };
    var st = {}, mo = {};

    rows.forEach(function (r) {
      var recv = r.received && r.received.ok ? r.received.iso : null;
      var stKey = r.repairStatus || "ไม่ระบุสถานะ";
      st[stKey] = (st[stKey] || 0) + 1;
      var mKey = recv ? recv.slice(0, 7) : null;
      if (mKey && !mo[mKey]) mo[mKey] = { key: mKey, y: r.received.y, m: r.received.m, base: 0, pass: 0, fail: 0, wait: 0, total: 0 };
      var M = mKey ? mo[mKey] : null;
      if (M) M.total++;

      var hasEnd = !r.open && r.closed && r.closed.ok;
      /* ปิดแล้วแต่ไม่มีวันที่จบ → ไม่รู้ว่าใช้กี่วัน ตัดออกจากฐาน */
      if (!r.open && !hasEnd) { s.closed++; s.noEnd++; r._days = null; r._res = "noend"; return; }
      /* รถปิดแล้วตัดสินจากวันปิดจริงเสมอ · รถที่ยังไม่ปิดนับถึงวันนี้ (แก้ 17/11/2569 — เดิมนับถึง "ถึง" ของตัวกรอง ทำให้รถปิด 10/10 แสดงเป็นอยู่ในเกณฑ์) */
      var openAt = r.open;

      if (openAt) {
        s.open++;
        var d = recv ? bizDaysBetween(recv, at, hol) : null;
        r._days = d;
        if (d === null) { s.noDays++; r._res = "nodays"; return; }
        if (d < 0) d = 0;
        s.base++; if (M) M.base++;
        s.buckets[d <= 3 ? 0 : (d <= 7 ? 1 : (d <= 14 ? 2 : 3))]++;
        if (d > K) {
          s.overdue++; s.fail++; s.failOpen++; r._res = "overdue";
          if (M) M.fail++;
        } else {
          s.wait++; if (M) M.wait++;
          if (d >= N) { s.near++; r._res = "near"; } else { s.within++; r._res = "within"; }
        }
        return;
      }

      s.closed++;
      if (!recv) { s.noDays++; r._days = null; r._res = "nodays"; return; }
      var dc = bizDaysBetween(recv, r.closed.iso, hol);
      r._days = dc;
      s.measured++;
      s.daySum += dc;
      s.base++; if (M) M.base++;
      if (dc <= K) { s.pass++; r._res = "pass"; if (M) M.pass++; }
      else { s.fail++; s.failClosed++; r._res = "fail"; if (M) M.fail++; }
    });

    function rate(b, f) { return b > 0 ? (b - f) / b * 100 : null; }
    s.rate = rate(s.base, s.fail);
    s.avg = s.measured ? s.daySum / s.measured : null;
    s.byStatus = Object.keys(st).map(function (k) { return { status: k, count: st[k] }; })
      .sort(function (x, y) { return y.count - x.count; });
    s.months = Object.keys(mo).sort().map(function (k) {
      var x = mo[k];
      x.rate = rate(x.base, x.fail);
      x.label = monthShort(x.m) + " " + String((x.y + 543) % 100);
      return x;
    });
    return s;
  }
  var TH_MON = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  function monthShort(m) { return TH_MON[(m || 1) - 1]; }

  /* ---------- ตัวกรองของ Dashboard ข้อ 4 (มีผลกับทุกการ์ด กราฟ และตารางรายการ) ---------- */
  var REPAIR_FILTER = { from: "", to: "", status: "" };
  function repairFilteredRows() {
    var a = AGING();
    var f = REPAIR_FILTER;
    return ((a && a.rows) || []).filter(function (r) {
      var iso = r.received && r.received.ok ? r.received.iso : "";
      if (f.from && (!iso || iso < f.from)) return false;
      if (f.to && (!iso || iso > f.to)) return false;
      if (f.status && (r.repairStatus || "ไม่ระบุสถานะ") !== f.status) return false;
      return true;
    });
  }

  /* สถานะตัวกรองของตารางรายการ (คงอยู่ข้ามการวาดใหม่) */
  var AGING_FILTER = { res: "", q: "" };
  var AGING_FILTERS_WIRED = false;
  var AGING_PAGE = 1;
  var AGING_PAGE_SIZE = 20;

  var RK_ICONS = {
    car: '<path d="M5 17h14M6 17v2M18 17v2M4 13l2-5h12l2 5v4H4v-4Z"/><circle cx="8" cy="14.5" r=".9"/><circle cx="16" cy="14.5" r=".9"/>',
    wrench: '<path d="M14.5 6.5a4 4 0 0 1-5 5L5 16l3 3 4.5-4.5a4 4 0 0 1 5-5l-2.5-.5-.5-2.5Z"/>',
    alert: '<path d="M12 4 3 19h18L12 4Z"/><path d="M12 10v4M12 17h.01"/>',
    box: '<path d="M4 8l8-4 8 4-8 4-8-4Z"/><path d="M4 8v8l8 4 8-4V8M12 12v8"/>',
    check: '<circle cx="12" cy="12" r="8.5"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    cross: '<circle cx="12" cy="12" r="8.5"/><path d="m9.5 9.5 5 5M14.5 9.5l-5 5"/>',
    pct: '<path d="M6 18 18 6"/><circle cx="7.5" cy="7.5" r="2"/><circle cx="16.5" cy="16.5" r="2"/>',
    timer: '<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 1.5M10 3h4"/>'
  };
  function rkCard(tone, icon, label, value, ratio, sub) {
    var w = (ratio === null || !isFinite(ratio)) ? 0 : Math.max(0, Math.min(100, ratio * 100));
    return '<div class="rk-card rk-' + tone + '">' +
      '<div class="rk-top"><div class="rk-k">' + esc(label) + "</div>" +
        '<span class="rk-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
        RK_ICONS[icon] + "</svg></span></div>" +
      '<div class="rk-v">' + esc(value) + "</div>" +
      '<div class="rk-bar"><i style="width:' + w.toFixed(1) + '%"></i></div>' +
      '<div class="rk-d">' + sub + "</div></div>";
  }

  /* ---------- การ์ดแบบสมการ (ใช้กับข้อ 4) ----------
     kqHeroHtml: อัตราผ่านตัวใหญ่ + pill + เป้า + แถบมีขีดเป้า + สูตร · kqCard: การ์ดหนึ่งพจน์ของสมการ */
  function kqHeroHtml(o) {
    var st = dashRateState(o.rate, o.target);
    var pill = st === "none" ? (o.target === null ? '<span class="pill notarget">รอตั้งเป้าหมาย</span>' : "")
      : '<span class="pill ' + st + '">' + (st === "pass" ? "ผ่าน" : "ไม่ผ่าน") + "</span>";
    var w = o.rate === null ? 0 : Math.max(0, Math.min(100, o.rate));
    var rateTxt = o.rate === null ? "—" : pct(o.rate, 1);
    return '<div class="kq-hero kq-' + st + '">' +
      '<div class="kq-hero-k">' + esc(o.title) + "</div>" +
      '<div class="kq-hero-v"><span class="rk-v">' + rateTxt + "</span>" + pill +
        (o.target === null ? "" : '<span class="kq-hero-t">เป้า ≥ ' + pct(o.target, 0) + "</span>") + "</div>" +
      '<div class="kq-meter" role="img" aria-label="อัตราผ่าน ' + rateTxt + (o.target === null ? "" : " เป้า " + pct(o.target, 0)) + '">' +
        '<i style="width:' + w.toFixed(1) + '%"></i>' +
        (o.target === null ? "" : '<b style="left:' + Math.max(0, Math.min(100, o.target)).toFixed(1) + '%"></b>') + "</div>" +
      '<div class="kq-hero-d">' + o.detail + "</div></div>";
  }
  function kqCard(tone, label, v, base, sub) {
    return '<div class="kq-eq-c kq-' + tone + '"><div class="kq-eq-k">' + label + "</div>" +
      '<div class="rk-v">' + nf(v) + "</div>" +
      '<div class="kq-eq-p">' + (base ? pct(v / base * 100, 1) + " ของทั้งหมด" : "—") + "</div>" +
      '<div class="kq-eq-d">' + sub + "</div></div>";
  }
  function kqOp(t) { return '<span class="kq-op" aria-hidden="true">' + t + "</span>"; }

  function agingBody() {
    var a = AGING();
    if (!a || !a.ok) {
      return '<div class="panel"><div class="empty">' +
        "<b>ยังไม่มีข้อมูล KPI ติดตามรายการรอรถซ่อม</b><br>" +
        esc((a && a.reason) ||
          'เปิดไฟล์ "บันทึกรายการรถรอซ่อม" ไม่ได้ — ตรวจสอบสิทธิ์ของเจ้าของสคริปต์และ REPAIR_SS_ID ใน Code.gs') +
        "</div></div>";
    }
    return '<div id="rkRoot">' + repairDashHtml() + "</div>";
  }

  function repairFilterBar(a) {
    var statuses = {};
    (a.rows || []).forEach(function (r) { statuses[r.repairStatus || "ไม่ระบุสถานะ"] = 1; });
    var opts = '<option value="">ทุกสถานะ</option>' + Object.keys(statuses).sort().map(function (k) {
      return '<option value="' + esc(k) + '"' + (REPAIR_FILTER.status === k ? " selected" : "") + ">" + esc(k) + "</option>";
    }).join("");
    var active = REPAIR_FILTER.from || REPAIR_FILTER.to || REPAIR_FILTER.status;
    return '<div class="rk-filters">' +
      '<div class="fld"><label for="rkFrom">รับเข้าตั้งแต่</label><input id="rkFrom" type="date" value="' + esc(REPAIR_FILTER.from) + '"></div>' +
      '<div class="fld"><label for="rkTo">ถึง</label><input id="rkTo" type="date" value="' + esc(REPAIR_FILTER.to) + '"></div>' +
      '<div class="fld"><label for="rkStatus">สถานะ</label><select id="rkStatus">' + opts + "</select></div>" +
      (active ? '<button class="btn-ghost" type="button" data-act="rk-clear">ล้างตัวกรอง</button>' : "") +
      '<div class="rk-actions">' +
        (a.sourceUrl ? '<a class="btn-ghost" href="' + esc(a.sourceUrl) + '" target="_blank" rel="noopener">เปิดไฟล์ต้นทาง</a>' : "") +
        '<button class="btn-ghost" type="button" data-act="aging-cfg">ตั้งเป้าหมาย</button>' +
      "</div></div>";
  }

  function repairDashHtml() {
    var a = AGING();
    var rows = repairFilteredRows();
    var s = repairStats(rows);
    var asOfTxt = "ณ วันนี้";
    var K = repairKpiDays(), N = repairNearDays();
    var tgt = agingTarget();

    /* การ์ดแบบสมการ (ตกลงกับผู้ใช้ 14/11/2569 — การ์ด 8 ใบเดิมอ่านไม่เข้าใจ)
       แถวบน = อัตราผ่าน KPI (ตัวตัดสิน) · แถวล่าง = รถเข้า = ผ่าน + ไม่ผ่าน + รอ */
    var filtered4 = REPAIR_FILTER.from || REPAIR_FILTER.to || REPAIR_FILTER.status;
    var cards = kqHeroHtml({
        title: "อัตราผ่าน KPI รถรอซ่อม · " + asOfTxt + (filtered4 ? " · ในช่วงที่เลือก" : ""),
        rate: s.rate, target: tgt,
        detail: "(รถเข้า − ไม่ผ่าน) ÷ รถเข้า = (" + nf(s.base) + " − " + nf(s.fail) + ") ÷ " + nf(s.base) +
          " · เฉลี่ยปิดงาน " + (s.avg === null ? "—" : (Math.round(s.avg * 10) / 10).toFixed(1)) + " วันทำการ (เกณฑ์ ≤ " + K + ")"
      }) +
      '<div class="kq-eq" aria-label="รถเข้าทั้งหมด เท่ากับ ผ่าน บวก ไม่ผ่าน บวก รอ">' +
        kqCard("all", "รถเข้าทั้งหมด", s.base, s.base,
          "ฐาน 100% · " + (filtered4 ? "ในช่วงที่เลือก" : "ทุกรายการในไฟล์ต้นทาง") +
          (s.noEnd ? '<span class="kq-row dim"><span>ไม่นับ: ปิดแล้วไม่มีวันที่จบ</span><b>' + nf(s.noEnd) + "</b></span>" : "")) + kqOp("=") +
        kqCard("pass", "ผ่าน", s.pass, s.base, "ปิดงานภายใน " + K + " วันทำการ") + kqOp("+") +
        kqCard("fail", "ไม่ผ่าน", s.fail, s.base,
          '<span class="kq-row"><span>ปิดเกิน ' + K + " วันทำการ</span><b>" + nf(s.failClosed) + "</b></span>" +
          '<span class="kq-row"><span>ยังไม่ปิด ค้างเกิน ' + K + " วัน</span><b>" + nf(s.failOpen) + "</b></span>") + kqOp("+") +
        kqCard("wait", "รอ (ยังไม่ครบกำหนด)", s.wait, s.base,
          "ยังไม่ปิด ไม่เกิน " + K + " วันทำการ" +
          '<span class="kq-row"><span>ใกล้ครบกำหนด (' + N + "–" + K + " วัน)</span><b>" + nf(s.near) + "</b></span>") +
      "</div>";

    /* งานตามสถานะ — แตะเพื่อกรองรายการ */
    var maxSt = s.byStatus.length ? s.byStatus[0].count : 0;
    var stHtml = s.byStatus.length ? s.byStatus.map(function (x, i) {
      var w = maxSt ? x.count / maxSt * 100 : 0;
      var on = REPAIR_FILTER.status === x.status;
      return '<button type="button" class="rk-st' + (on ? " on" : "") + '" data-act="rk-status" data-status="' + esc(x.status) +
        '" aria-pressed="' + (on ? "true" : "false") + '">' +
        '<span class="rk-st-l">' + esc(x.status) + "</span>" +
        '<span class="rk-st-t"><i style="width:' + w.toFixed(1) + "%;background:" + RK_ST_COLORS[i % RK_ST_COLORS.length] + '"></i></span>' +
        '<span class="rk-st-n">' + nf(x.count) + "</span></button>";
    }).join("") : '<div class="empty">ไม่มีรายการ</div>';

    var baseN = s.base || 0;
    function legend(cls, label, n) {
      return '<li><span class="rk-dot ' + cls + '"></span><span class="rk-lg-l">' + label + "</span>" +
        "<b>" + nf(n) + '</b><span class="rk-lg-p">(' + (baseN ? pct(n / baseN * 100, 1) : "—") + ")</span></li>";
    }

    var maxB = Math.max.apply(null, s.buckets.concat([1]));
    var bLabels = ["0–3 วัน", "4–7 วัน", "8–14 วัน", "15+ วัน"];
    var bHtml = s.buckets.map(function (n, i) {
      return '<div class="rk-b rk-b' + i + '"><b>' + nf(n) + '</b><span class="rk-b-t"><i style="height:' +
        (n / maxB * 100).toFixed(1) + '%"></i></span><span class="rk-b-l">' + bLabels[i] + "</span></div>";
    }).join("");

    return repairFilterBar(a) +
      cards +
      '<div class="rk-grid">' +
        '<div class="panel"><div class="sec-title"><h2>งานตามสถานะ</h2><span>แตะแถบเพื่อเปิดรายการในสถานะนั้น</span></div>' +
          '<div class="rk-sts">' + stHtml + "</div></div>" +
        '<div class="panel"><div class="sec-title"><h2>ภาพรวม KPI</h2><span>รถที่รับเข้าทั้งหมด · ไม่รวมไม่มีวันที่จบ (' + nf(s.noEnd) + ' คัน)</span></div>' +
          '<div class="rk-donut"><div class="rk-donut-c"><canvas id="rkDonut" aria-label="สัดส่วนผล KPI"></canvas>' +
            '<div class="rk-donut-t"><b>' + (s.rate === null ? "—" : pct(s.rate, 1)) + "</b><span>อัตราผ่าน KPI</span></div></div>" +
            '<ul class="rk-legend">' + legend("pass", "ผ่าน", s.pass) + legend("fail", "ไม่ผ่าน", s.fail) +
              legend("noend", "รอ (ยังไม่ครบ " + K + " วัน)", s.wait) + "</ul></div></div>" +
      "</div>" +
      '<div class="rk-grid">' +
        '<div class="panel"><div class="sec-title"><h2>แนวโน้ม KPI รายเดือน</h2>' +
          "<span>ตามเดือนที่รับเข้า · แท่ง = ผ่าน / ไม่ผ่าน / รอ · เส้น = อัตราผ่าน % (ฐาน = รถเข้าเดือนนั้น)</span></div>" +
          (s.months.length ? '<div class="chart-box"><canvas id="agingKpiChart"></canvas></div>'
                           : '<div class="empty">ไม่มีข้อมูลในช่วงที่เลือก</div>') + "</div>" +
        '<div class="panel"><div class="sec-title"><h2>อายุงานที่ยังไม่ปิด</h2>' +
          "<span>นับวันทำการถึงวันนี้ · ใกล้ครบกำหนด = " + N + "–" + K + " วัน</span></div>" +
          '<div class="rk-buckets">' + bHtml + "</div></div>" +
      "</div>" +
      agingListPanel(rows);
  }
  var RK_ST_COLORS = ["#166534", "#16a34a", "#0e7490", "#15803d", "#5a6a61", "#84cc16", "#b45309", "#7c3aed"];

  /* วาดหน้าข้อ 4 ใหม่ทั้งก้อน (ตัวกรอง Dashboard เปลี่ยน) แล้ววาดกราฟ + นับตัวเลข */
  function renderRepairDash() {
    var root = document.getElementById("rkRoot");
    if (!root) return;
    root.innerHTML = repairDashHtml();
    if (currentView === "kpi4") { renderAgingChart(); countUp(root); }
  }

  /* ---------- ตารางรายการรถรอซ่อม ---------- */
  var RK_RES = {
    pass: ["ผ่าน", "pass"], fail: ["ไม่ผ่าน", "fail"], noend: ["ไม่มีวันที่จบ", "review"],
    overdue: ["ไม่ผ่าน (ค้างเกิน)", "fail"], near: ["ใกล้ครบกำหนด", "notarget"], within: ["อยู่ในเกณฑ์", "pending"],
    nodays: ["ไม่มีวันที่รับเข้า", "pending"]
  };
  var AGING_RES_OPTS = [
    { v: "", t: "ทั้งหมด" }, { v: "overdue", t: "ค้าง · เกินเกณฑ์ (ไม่ผ่าน)" }, { v: "near", t: "ค้าง · ใกล้ครบกำหนด (รอ)" },
    { v: "within", t: "ค้าง · อยู่ในเกณฑ์ (รอ)" }, { v: "pass", t: "ปิดแล้ว · ผ่าน" }, { v: "fail", t: "ปิดแล้ว · ไม่ผ่าน" },
    { v: "noend", t: "ปิดแล้ว · ไม่มีวันที่จบ" }
  ];

  function agingFilteredRows(rows) {
    var f = AGING_FILTER;
    var q = (f.q || "").trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (f.res && r._res !== f.res) return false;
      if (q) {
        var hay = [r.id, r.itemNo, r.product, r.serial, r.ticket, r.from, r.symptom,
                   r.action, r.tech, r.repairStatus].join(" ").toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    out.sort(function (x, y) {
      var xi = (x.received && x.received.ok) ? x.received.iso : "0000-00-00";
      var yi = (y.received && y.received.ok) ? y.received.iso : "0000-00-00";
      if (xi < yi) return 1;
      if (xi > yi) return -1;
      return y.row - x.row;
    });
    return out;
  }

  function agingRowsHtml(total, list, offset) {
    if (!list.length) {
      return '<tr><td colspan="11" class="empty">' +
        (total ? "ไม่พบรายการที่ตรงกับตัวกรอง" : "ไม่มีรายการในช่วงที่เลือก") + "</td></tr>";
    }
    var start = offset || 0;
    var dash = '<span class="dim">—</span>';
    return list.map(function (r, i) {
      var res = RK_RES[r._res] || ["—", "pending"];
      return "<tr>" +
        '<td class="num dim">' + (start + i + 1) + "</td>" +
        '<td class="mono">' + (r.received && r.received.ok ? dateText(r.received) : dash) + "</td>" +
        '<td class="mono">' + (esc(r.id) || dash) + "</td>" +
        '<td class="mono">' + (esc(r.itemNo) || dash) + "</td>" +
        '<td class="trunc" title="' + esc(r.product) + '">' + esc(r.product) + "</td>" +
        '<td class="trunc mono" title="' + esc(r.serial) + '">' + (esc(r.serial) || dash) + "</td>" +
        '<td class="trunc" title="' + esc(r.from) + '">' + (esc(r.from) || dash) + "</td>" +
        '<td><span class="pill ' + (r.open ? "pending" : "sheet") + '">' + (esc(r.repairStatus) || "—") + "</span></td>" +
        '<td class="mono">' + ((r.closed && r.closed.ok) ? dateText(r.closed) : dash) + "</td>" +
        '<td class="num">' + (r._days === null || r._days === undefined ? "—" : nf(r._days)) + "</td>" +
        '<td><span class="pill ' + res[1] + '">' + res[0] + "</span></td>" +
        "</tr>";
    }).join("");
  }

  /* ตัดช่วงข้อมูลตามหน้าปัจจุบัน + คุมไม่ให้เลขหน้าเกินจำนวนหน้า */
  function agingPageSlice(list) {
    var total = list.length;
    var pages = Math.max(1, Math.ceil(total / AGING_PAGE_SIZE));
    if (AGING_PAGE > pages) AGING_PAGE = pages;
    if (AGING_PAGE < 1) AGING_PAGE = 1;
    var from = (AGING_PAGE - 1) * AGING_PAGE_SIZE;
    return { items: list.slice(from, from + AGING_PAGE_SIZE), from: from, pages: pages, total: total };
  }

  function agingPagerHtml(pg) {
    if (pg.pages <= 1) return "";
    var first = pg.total ? pg.from + 1 : 0;
    var last = Math.min(pg.from + AGING_PAGE_SIZE, pg.total);
    return '<div class="pager" id="afPager" role="group" aria-label="แบ่งหน้ารายการ">' +
      '<span>แสดง ' + nf(first) + "–" + nf(last) + " จาก " + nf(pg.total) + " รายการ</span>" +
      '<button class="pg-btn" type="button" data-act="aging-page" data-page="' + (AGING_PAGE - 1) + '"' +
        (AGING_PAGE <= 1 ? " disabled" : "") + ">ก่อนหน้า</button>" +
      '<span class="pg-now">หน้า ' + AGING_PAGE + " / " + pg.pages + "</span>" +
      '<button class="pg-btn" type="button" data-act="aging-page" data-page="' + (AGING_PAGE + 1) + '"' +
        (AGING_PAGE >= pg.pages ? " disabled" : "") + ">ถัดไป</button>" +
      "</div>";
  }

  function agingListPanel(rows) {
    var resOpts = AGING_RES_OPTS.map(function (o) {
      return '<option value="' + esc(o.v) + '"' + (AGING_FILTER.res === o.v ? " selected" : "") + ">" + esc(o.t) + "</option>";
    }).join("");
    var list = agingFilteredRows(rows);
    var pg = agingPageSlice(list);
    var head = "<tr>" +
      '<th class="num">#</th><th>วันที่รับเข้า</th><th>ID</th><th>Item No.</th>' +
      "<th>รายละเอียดสินค้า</th><th>Serial No.</th><th>รับจาก</th>" +
      "<th>สถานะงานซ่อม</th><th>วันที่เสร็จ</th>" +
      '<th class="num">วันทำการ</th><th>ผล</th></tr>';

    return '<div class="panel" id="rkList">' +
      '<div class="sec-title"><h2>รายการรถรอซ่อม</h2>' +
        "<span>ตามตัวกรองด้านบน · อ่านอย่างเดียว — เพิ่ม/แก้ไขที่ระบบบันทึกรายการรถรอซ่อม</span></div>" +
      '<div class="filters">' +
        '<div class="fld"><label for="afRes">ผล / อายุงาน</label><select id="afRes">' + resOpts + "</select></div>" +
        '<div class="fld"><label for="afQ">ค้นหา</label><input id="afQ" type="search" value="' +
          esc(AGING_FILTER.q) + '" placeholder="ID, Item No., สินค้า, Serial, ร้านค้า, ช่าง…"></div>' +
        '<button class="btn-ghost" id="afReset" type="button">ล้างตัวกรอง</button>' +
        '<div class="count" id="afCount" role="status" aria-live="polite">แสดง ' + nf(list.length) +
          " จาก " + nf(rows.length) + " รายการ</div>" +
      "</div>" +
      '<div class="tbl-scroll"><table id="tblAging" class="tbl-compact"><thead>' + head + "</thead><tbody>" +
        agingRowsHtml(rows.length, pg.items, pg.from) + "</tbody></table></div>" +
      agingPagerHtml(pg) +
      "</div>";
  }

  function renderAgingRows() {
    var a = AGING();
    if (!a || !a.ok) return;
    var tb = document.querySelector("#tblAging tbody");
    if (!tb) return;
    var rows = repairFilteredRows();
    repairStats(rows);                       /* เติม _days / _res ให้แถว */
    var list = agingFilteredRows(rows);
    var pg = agingPageSlice(list);
    tb.innerHTML = agingRowsHtml(rows.length, pg.items, pg.from);
    var c = document.getElementById("afCount");
    if (c) c.textContent = "แสดง " + nf(pg.total) + " จาก " + nf(rows.length) + " รายการ";
    var pager = document.getElementById("afPager");
    var html = agingPagerHtml(pg);
    if (pager) {
      if (!html) pager.parentNode.removeChild(pager);
      else pager.outerHTML = html;
    } else if (html) {
      var host = document.getElementById("rkList");
      if (host) host.insertAdjacentHTML("beforeend", html);
    }
  }

  function wireAgingFilters() {
    if (AGING_FILTERS_WIRED) return;
    AGING_FILTERS_WIRED = true;

    document.addEventListener("change", function (e) {
      var id = e.target && e.target.id;
      if (id === "afRes") { AGING_FILTER.res = e.target.value; AGING_PAGE = 1; renderAgingRows(); }
      else if (id === "rkFrom" || id === "rkTo" || id === "rkStatus") {
        REPAIR_FILTER[id === "rkFrom" ? "from" : (id === "rkTo" ? "to" : "status")] = e.target.value;
        AGING_PAGE = 1;
        renderRepairDash();
      }
    });

    document.addEventListener("input", function (e) {
      if (e.target && e.target.id === "afQ") {
        AGING_FILTER.q = e.target.value;
        AGING_PAGE = 1;
        renderAgingRows();
      }
    });

    document.addEventListener("click", function (e) {
      if (e.target && e.target.id === "afReset") {
        AGING_FILTER.res = "";
        AGING_FILTER.q = "";
        AGING_PAGE = 1;
        var s1 = document.getElementById("afRes");
        var q = document.getElementById("afQ");
        if (s1) s1.value = "";
        if (q) q.value = "";
        renderAgingRows();
        return;
      }
      var el = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
      if (!el) return;
      var act = el.getAttribute("data-act");
      if (act === "aging-page") {
        e.preventDefault();
        var p = parseInt(el.getAttribute("data-page"), 10);
        if (isFinite(p)) { AGING_PAGE = p; renderAgingRows(); }
      } else if (act === "rk-status") {
        e.preventDefault();
        var stv = el.getAttribute("data-status");
        REPAIR_FILTER.status = REPAIR_FILTER.status === stv ? "" : stv;
        AGING_PAGE = 1;
        renderRepairDash();
        var list = document.getElementById("rkList");
        if (list && REPAIR_FILTER.status && list.scrollIntoView) list.scrollIntoView({ behavior: REDUCED ? "auto" : "smooth", block: "start" });
      } else if (act === "rk-clear") {
        e.preventDefault();
        REPAIR_FILTER.from = ""; REPAIR_FILTER.to = ""; REPAIR_FILTER.status = "";
        AGING_PAGE = 1;
        renderRepairDash();
      }
    });
  }

  /* =====================================================================
     ข้อ 3 — KPI ส่งเบิกสินค้า (ไม่มีสินค้า / ส่งพ่นสี) จากไฟล์สถานะการส่งเบิกสินค้า
     เซิร์ฟเวอร์คัดเฉพาะแถวที่เข้าเกณฑ์ (kind = nostock | paint) · หน้าเว็บนับวันทำการเอง
     เริ่มนับวันถัดจาก "รอบวันที่เบิกสินค้า" ถึงวันแพ็ก · ไม่ผ่านเมื่อ ≥ เกณฑ์ (2 / 5 วันทำการ)
     ===================================================================== */
  function PICK() { return D.pick || null; }
  var PK_KIND = { nostock: "ไม่มีสินค้า", paint: "ส่งพ่นสี" };
  function pickDays(kind) {
    var p = PICK() || {};
    return kind === "paint" ? (p.paintDays || 5) : (p.nostockDays || 2);
  }
  function pickTarget() {
    var p = PICK();
    return (p && p.target !== null && p.target !== undefined && isFinite(p.target)) ? p.target : null;
  }

  /* ฐาน 100% = ทุกรายการเบิก (pick.base "yyyy-MM-dd|platform": n) ตามตัวกรองวันที่/Platform
     ตัวกรองประเภทไม่เปลี่ยนฐาน — กรองเฉพาะแถวปัญหา */
  function pickAllBase() { return pickFilteredBase({ from: "", to: "", platform: "" }); }
  function pickFilteredBase(filter) {
    var p = PICK() || {}, f = filter || PICK_FILTER, b = p.base || {};
    var out = { total: 0, months: {}, platforms: {} };
    Object.keys(b).forEach(function (key) {
      var cut = key.indexOf("|"), iso = key.slice(0, cut), plat = key.slice(cut + 1) || "ไม่ระบุ";
      var n = +b[key] || 0;
      if (f.from && iso < f.from) return;
      if (f.to && iso > f.to) return;
      if (f.platform && plat !== f.platform) return;
      out.total += n;
      out.months[iso.slice(0, 7)] = (out.months[iso.slice(0, 7)] || 0) + n;
      out.platforms[plat] = (out.platforms[plat] || 0) + n;
    });
    return out;
  }

  /* KPI = (ฐาน − ไม่ผ่าน) ÷ ฐาน · ไม่ผ่าน = แพ็กเกินเกณฑ์ หรือยังไม่แพ็กแต่ถึงเกณฑ์แล้ว (ไม่ผ่านทันที)
     รอแพ็ก (wait) = ยังไม่แพ็กและยังไม่ถึงเกณฑ์ · ผ่าน = ฐาน − ไม่ผ่าน − รอแพ็ก */
  function pickStats(rows, base) {
    var p = PICK() || {};
    base = base || { total: 0, months: {}, platforms: {} };
    var hol = {};
    (p.holidays || []).forEach(function (h) { hol[h] = true; });
    var today = repairTodayIso();
    function blank() { return { total: 0, fail: 0, failPack: 0, failOpen: 0, wait: 0, daySum: 0, measured: 0, rate: null, avg: null }; }
    var s = blank();
    s.k = { nostock: blank(), paint: blank() };
    var mo = {}, pf = {};
    function month(key) {
      if (!mo[key]) mo[key] = { key: key, y: +key.slice(0, 4), m: +key.slice(5, 7), base: base.months[key] || 0, fail: 0, wait: 0, total: 0, nf: 0, pf: 0 };
      return mo[key];
    }
    function plat(key) {
      if (!pf[key]) pf[key] = { platform: key, base: base.platforms[key] || 0, fail: 0, wait: 0, total: 0 };
      return pf[key];
    }
    Object.keys(base.months).forEach(month);
    Object.keys(base.platforms).forEach(plat);

    rows.forEach(function (r) {
      var K = pickDays(r.kind), g = s.k[r.kind] || s.k.nostock;
      var start = r.round && r.round.ok ? r.round.iso : null;
      var M = start ? month(start.slice(0, 7)) : null;
      var P = plat(r.platform || "ไม่ระบุ");
      s.total++; g.total++; P.total++;
      if (M) M.total++;

      var fail, open = !(r.pack && r.pack.ok);
      if (open) {
        var od = start ? bizDaysBetween(start, today, hol) : null;
        r._days = od;
        fail = od !== null && od >= K;
        r._res = fail ? "overdue" : "open";
      } else {
        var d = bizDaysBetween(start, r.pack.iso, hol);
        r._days = d;
        fail = d >= K;
        r._res = fail ? "fail" : "pass";
        s.measured++; g.measured++; s.daySum += d; g.daySum += d;
      }
      if (fail) {
        s.fail++; g.fail++; P.fail++;
        if (open) { s.failOpen++; g.failOpen++; } else { s.failPack++; g.failPack++; }
        if (M) { M.fail++; M[r.kind === "paint" ? "pf" : "nf"]++; }
      } else if (open) {
        s.wait++; g.wait++; P.wait++;
        if (M) M.wait++;
      }
    });

    function rate(b, f) { return b > 0 ? Math.max(0, b - f) / b * 100 : null; }
    s.base = base.total;
    s.overdue = s.failOpen;
    s.pass = Math.max(0, s.base - s.fail - s.wait);
    s.rate = rate(s.base, s.fail);
    [s, s.k.nostock, s.k.paint].forEach(function (x) {
      if (x !== s) { x.overdue = x.failOpen; x.rate = rate(s.base, x.fail); }
      x.avg = x.measured ? x.daySum / x.measured : null;
    });
    s.months = Object.keys(mo).sort().map(function (k) {
      var x = mo[k];
      x.pass = Math.max(0, x.base - x.fail - x.wait);
      x.rate = rate(x.base, x.fail);
      x.rateN = rate(x.base, x.nf);
      x.rateP = rate(x.base, x.pf);
      x.label = monthShort(x.m) + " " + String((x.y + 543) % 100);
      return x;
    });
    s.platforms = Object.keys(pf).map(function (k) {
      var x = pf[k];
      x.rate = rate(x.base, x.fail);
      return x;
    }).sort(function (a, b) { return b.base - a.base || b.total - a.total; });
    return s;
  }

  /* ตัวกรองของหน้า (มีผลกับทุกการ์ด กราฟ และตาราง) */
  var PICK_FILTER = { from: "", to: "", kind: "", platform: "" };
  var PICK_LIST = { res: "", q: "" };
  var PICK_PAGE = 1, PICK_PAGE_SIZE = 20, PICK_WIRED = false;

  function pickFilteredRows() {
    var p = PICK(), f = PICK_FILTER;
    return ((p && p.rows) || []).filter(function (r) {
      var iso = r.round && r.round.ok ? r.round.iso : "";
      if (f.from && (!iso || iso < f.from)) return false;
      if (f.to && (!iso || iso > f.to)) return false;
      if (f.kind && r.kind !== f.kind) return false;
      if (f.platform && (r.platform || "ไม่ระบุ") !== f.platform) return false;
      return true;
    });
  }

  function pickBody() {
    var p = PICK();
    if (!p || !p.ok) {
      return '<div class="panel"><div class="empty"><b>ยังไม่มีข้อมูล KPI ส่งเบิกสินค้า</b><br>' +
        esc((p && p.reason) || 'เปิดไฟล์ "สถานะการส่งเบิกสินค้า" ไม่ได้ — ตรวจสอบสิทธิ์ของเจ้าของสคริปต์และ PICK_SS_ID ใน Code.gs') +
        "</div></div>";
    }
    return '<div id="pkRoot">' + pickDashHtml() + "</div>";
  }

  function pickFilterBar(p) {
    var plats = pickAllBase().platforms;
    (p.rows || []).forEach(function (r) { plats[r.platform || "ไม่ระบุ"] = 1; });
    function opt(v, t, cur) { return '<option value="' + esc(v) + '"' + (cur === v ? " selected" : "") + ">" + esc(t) + "</option>"; }
    var kindOpts = opt("", "ทั้งสองประเภท", PICK_FILTER.kind) + opt("nostock", "ไม่มีสินค้า", PICK_FILTER.kind) + opt("paint", "ส่งพ่นสี", PICK_FILTER.kind);
    var platOpts = opt("", "ทุก Platform", PICK_FILTER.platform) +
      Object.keys(plats).sort().map(function (k) { return opt(k, k, PICK_FILTER.platform); }).join("");
    var active = PICK_FILTER.from || PICK_FILTER.to || PICK_FILTER.kind || PICK_FILTER.platform;
    return '<div class="rk-filters">' +
      '<div class="fld"><label for="pkFrom">รอบเบิกตั้งแต่</label><input id="pkFrom" type="date" min="' + esc(p.startIso || "") + '" value="' + esc(PICK_FILTER.from) + '"></div>' +
      '<div class="fld"><label for="pkTo">ถึง</label><input id="pkTo" type="date" value="' + esc(PICK_FILTER.to) + '"></div>' +
      '<div class="fld"><label for="pkKind">ประเภท</label><select id="pkKind">' + kindOpts + "</select></div>" +
      '<div class="fld"><label for="pkPlat">Platform</label><select id="pkPlat">' + platOpts + "</select></div>" +
      (active ? '<button class="btn-ghost" type="button" data-act="pk-clear">ล้างตัวกรอง</button>' : "") +
      '<div class="rk-actions">' +
        (p.sourceUrl ? '<a class="btn-ghost" href="' + esc(p.sourceUrl) + '" target="_blank" rel="noopener">เปิดไฟล์ต้นทาง</a>' : "") +
        '<button class="btn-ghost" type="button" data-act="pick-cfg">ตั้งเป้าหมาย</button>' +
      "</div></div>";
  }

  function pickKindRow(kind, g, base) {
    var K = pickDays(kind);
    var wf = base ? Math.min(100, g.fail / base * 100) : 0;
    var on = PICK_FILTER.kind === kind;
    return '<button type="button" class="pk-kind' + (on ? " on" : "") + '" data-act="pk-kind" data-kind="' + kind + '" aria-pressed="' + on + '">' +
      '<div class="pk-kind-hd"><b>' + PK_KIND[kind] + '</b><span class="dim">ไม่ผ่านเมื่อ ≥ ' + K + " วันทำการ</span>" +
        '<span class="pk-kind-r">' + (g.rate === null ? "—" : pct(g.rate, 1)) + "</span></div>" +
      '<div class="pk-split" aria-hidden="true"><i class="p" style="width:' + (base ? 100 - wf : 0).toFixed(1) + '%"></i><i class="f" style="width:' + wf.toFixed(1) + '%"></i></div>' +
      '<div class="pk-kind-ft"><span><span class="rk-dot fail"></span>ไม่ผ่าน <b>' + nf(g.fail) + "</b>" +
          ' <em>(แพ็กเกิน ' + nf(g.failPack) + " · ค้างเกิน " + nf(g.failOpen) + ")</em></span>" +
        '<span><span class="rk-dot noend"></span>รอแพ็ก <b>' + nf(g.wait) + "</b></span>" +
        '<span class="dim">ดึง KPI ลง ' + (base ? pct(g.fail / base * 100, 1) : "—") + "</span>" +
        '<span class="dim">เฉลี่ย ' + (g.avg === null ? "—" : g.avg.toFixed(1)) + " วัน</span></div>" +
      "</button>";
  }

  function pickDashHtml() {
    var p = PICK();
    var rows = pickFilteredRows();
    var s = pickStats(rows, pickFilteredBase());
    var tgt = pickTarget();
    var n = s.k.nostock, pt = s.k.paint;
    var filtered = PICK_FILTER.from || PICK_FILTER.to || PICK_FILTER.kind || PICK_FILTER.platform;
    function share(v) { return s.base ? v / s.base : 0; }
    function drag(g) { return s.base ? pct(g.fail / s.base * 100, 1) : "—"; }

    var cards =
      rkCard("green", "box", "รายการเบิกทั้งหมด", nf(s.base), s.base ? 1 : 0,
        "ฐาน 100% · ไม่รวมฝากส่ง · " + (filtered ? "ในช่วงที่เลือก" : "รอบเบิกตั้งแต่ " + esc(isoThai(p.startIso)))) +
      rkCard("teal", "alert", "ไม่มีสินค้า ไม่ผ่าน", nf(n.fail), share(n.fail),
        "ดึง KPI ลง " + drag(n) + " · เกณฑ์ < " + pickDays("nostock") + " วัน") +
      rkCard("deep", "wrench", "ส่งพ่นสี ไม่ผ่าน", nf(pt.fail), share(pt.fail),
        "ดึง KPI ลง " + drag(pt) + " · เกณฑ์ < " + pickDays("paint") + " วัน") +
      rkCard("red", "timer", "รอแพ็ก", nf(s.wait), share(s.wait),
        "ยังไม่แพ็ก · ยังไม่ถึงเกณฑ์") +
      rkCard("mint", "check", "KPI ผ่าน", nf(s.pass), share(s.pass), "รายการเบิกที่ไม่ติดเกณฑ์") +
      rkCard("orange", "cross", "KPI ไม่ผ่าน", nf(s.fail), share(s.fail),
        "แพ็กเกินเกณฑ์ " + nf(s.failPack) + " · ค้างเกินเกณฑ์ " + nf(s.failOpen)) +
      rkCard("olive", "pct", "อัตราผ่าน KPI", s.rate === null ? "—" : pct(s.rate, 1), s.rate === null ? 0 : s.rate / 100,
        "(ทั้งหมด − ไม่ผ่าน) ÷ ทั้งหมด (" + nf(s.base) + ")" + (tgt === null ? "" : " · เป้า " + pct(tgt, 0))) +
      rkCard("blue", "timer", "เฉลี่ยวันทำการ", s.avg === null ? "—" : s.avg.toFixed(1) + " วัน", s.avg === null ? 0 : Math.min(1, s.avg / pickDays("paint")),
        "ไม่มีสินค้า " + (n.avg === null ? "—" : n.avg.toFixed(1)) + " · ส่งพ่นสี " + (pt.avg === null ? "—" : pt.avg.toFixed(1)));

    var maxP = s.platforms.length ? s.platforms[0].base : 0;
    var platHtml = s.platforms.length ? s.platforms.map(function (x, i) {
      var on = PICK_FILTER.platform === x.platform;
      return '<button type="button" class="rk-st' + (on ? " on" : "") + '" data-act="pk-plat" data-plat="' + esc(x.platform) +
        '" aria-pressed="' + on + '" title="ทั้งหมด ' + x.base + " · ไม่ผ่าน " + x.fail + " · รอแพ็ก " + x.wait + '">' +
        '<span class="rk-st-l">' + esc(x.platform) + ' <span class="dim">' + (x.rate === null ? "" : pct(x.rate, 0)) + "</span></span>" +
        '<span class="rk-st-t"><i style="width:' + (maxP ? x.base / maxP * 100 : 0).toFixed(1) + "%;background:" + RK_ST_COLORS[i % RK_ST_COLORS.length] + '"></i></span>' +
        '<span class="rk-st-n">' + nf(x.base) + "</span></button>";
    }).join("") : '<div class="empty">ไม่มีรายการ</div>';

    var allN = s.base;
    function legend(cls, label, v) {
      return '<li><span class="rk-dot ' + cls + '"></span><span class="rk-lg-l">' + label + "</span><b>" + nf(v) +
        '</b><span class="rk-lg-p">(' + (allN ? pct(v / allN * 100, 1) : "—") + ")</span></li>";
    }

    var ex = p.excluded || {};
    return pickFilterBar(p) +
      '<div class="rk-cards">' + cards + "</div>" +
      '<div class="rk-grid">' +
        '<div class="panel"><div class="sec-title"><h2>ผลแยกตามประเภท</h2><span>แตะเพื่อกรองเฉพาะประเภทนั้น</span></div>' +
          '<div class="pk-kinds">' + pickKindRow("nostock", n, s.base) + pickKindRow("paint", pt, s.base) + "</div></div>" +
        '<div class="panel"><div class="sec-title"><h2>ภาพรวม KPI</h2><span>ทุกรายการเบิก แยกตามผล</span></div>' +
          '<div class="rk-donut"><div class="rk-donut-c"><canvas id="pkDonut" aria-label="สัดส่วนผล KPI ส่งเบิกสินค้า"></canvas>' +
            '<div class="rk-donut-t"><b>' + (s.rate === null ? "—" : pct(s.rate, 1)) + "</b><span>อัตราผ่าน KPI</span></div></div>" +
            '<ul class="rk-legend">' + legend("pass", "ผ่าน", s.pass) + legend("fail", "ไม่ผ่าน", s.fail) +
              legend("noend", "รอแพ็ก", s.wait) + "</ul></div></div>" +
      "</div>" +
      '<div class="rk-grid">' +
        '<div class="panel"><div class="sec-title"><h2>แนวโน้ม KPI รายเดือน</h2>' +
          "<span>ตามเดือนของรอบเบิก · แท่ง = ผ่าน/ไม่ผ่าน · เส้น = อัตราผ่าน %</span></div>" +
          (s.months.length ? '<div class="chart-box"><canvas id="pickKpiChart"></canvas></div>'
                           : '<div class="empty">ไม่มีข้อมูลในช่วงที่เลือก</div>') + "</div>" +
        '<div class="panel"><div class="sec-title"><h2>ตาม Platform</h2><span>รายการเบิกทั้งหมด · % = อัตราผ่าน · แตะเพื่อกรอง</span></div>' +
          '<div class="rk-sts">' + platHtml + "</div></div>" +
      "</div>" +
      pickListPanel(rows) +
      '<p class="dim pk-note">ฐาน KPI = ทุกรายการเบิกตั้งแต่ ' + esc(isoThai(p.startIso)) + " (" + nf(p.baseTotal || 0) + " แถว) · " +
        "KPI = (ทั้งหมด − ไม่ผ่าน) ÷ ทั้งหมด · ยังไม่แพ็กแต่ถึงเกณฑ์ = ไม่ผ่านทันที · " +
        "ไม่รวม: แถวที่มีคำว่า “ฝากส่ง” " + nf(ex.fz || 0) + " แถว · ไม่มีสินค้า/ส่งพ่นสีที่รอบเบิกก่อน " + esc(isoThai(p.startIso)) + " " +
        nf(ex.before || 0) + " แถว" + ((ex.noRoundAll || ex.noRound) ? " · อ่านรอบวันที่ไม่ได้ " + nf(ex.noRoundAll || ex.noRound) + " แถว" : "") +
        " · ส่งพ่นสี = สถานะ/ระบุเหตุผล/ระบุ SKU 1 มีคำว่า “พ่นสี” · ไม่มีสินค้า = กรอก ระบุ SKU 1</p>";
  }

  function isoThai(iso) {
    var t = String(iso || "").split("-");
    return t.length === 3 ? (+t[2]) + "/" + (+t[1]) + "/" + (+t[0] + 543) : "—";
  }

  var PK_RES = {
    pass: ["ผ่าน", "pass"], fail: ["ไม่ผ่าน · แพ็กเกินเกณฑ์", "fail"],
    overdue: ["ไม่ผ่าน · ค้างเกินเกณฑ์", "fail"], open: ["รอแพ็ก", "pending"]
  };
  var PK_RES_OPTS = [
    { v: "", t: "ทั้งหมด" }, { v: "pass", t: "ผ่าน" }, { v: "fail", t: "ไม่ผ่าน · แพ็กเกินเกณฑ์" },
    { v: "overdue", t: "ไม่ผ่าน · ค้างเกินเกณฑ์" }, { v: "open", t: "รอแพ็ก (ยังไม่ถึงเกณฑ์)" }
  ];

  function pickListRows(rows) {
    var q = (PICK_LIST.q || "").trim().toLowerCase();
    var out = rows.filter(function (r) {
      if (PICK_LIST.res && r._res !== PICK_LIST.res) return false;
      if (q && [r.ticket, r.platform, r.onsite, r.sku1, r.reason, r.status, r.id].join(" ").toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    out.sort(function (x, y) {
      var xi = x.round.iso, yi = y.round.iso;
      if (xi !== yi) return xi < yi ? 1 : -1;
      return y.row - x.row;
    });
    return out;
  }

  function pickRowsHtml(total, list, offset) {
    if (!list.length) {
      return '<tr><td colspan="10" class="empty">' + (total ? "ไม่พบรายการที่ตรงกับตัวกรอง" : "ไม่มีรายการในช่วงที่เลือก") + "</td></tr>";
    }
    var dash = '<span class="dim">—</span>';
    return list.map(function (r, i) {
      var res = PK_RES[r._res] || ["—", "pending"];
      var detail = r.sku1 || r.reason;
      return "<tr>" +
        '<td class="num dim">' + ((offset || 0) + i + 1) + "</td>" +
        '<td class="mono">' + esc(isoThai(r.round.iso)) + "</td>" +
        '<td class="trunc" title="' + esc(r.ticket) + '">' + (esc(r.ticket) || dash) + "</td>" +
        "<td>" + (esc(r.platform) || dash) + '<div class="dim" style="font-size:.75rem">' + esc(r.onsite) + "</div></td>" +
        '<td><span class="pill ' + (r.kind === "paint" ? "notarget" : "review") + '">' + PK_KIND[r.kind] + "</span></td>" +
        '<td class="trunc" title="' + esc(r.sku1 + (r.reason ? " · " + r.reason : "")) + '">' + (esc(detail) || dash) + "</td>" +
        '<td class="mono">' + (r.pack && r.pack.ok ? esc(isoThai(r.pack.iso)) + (r.pack.time ? ' <span class="dim">' + esc(r.pack.time) + "</span>" : "") : dash) + "</td>" +
        "<td>" + (esc(r.status) || dash) + "</td>" +
        '<td class="num">' + (r._days === null || r._days === undefined ? "—" : nf(r._days)) + "</td>" +
        '<td><span class="pill ' + res[1] + '">' + res[0] + "</span></td>" +
        "</tr>";
    }).join("");
  }

  function pickPager(pg) {
    if (pg.pages <= 1) return "";
    return '<div class="pager" id="pkPager" role="group" aria-label="แบ่งหน้ารายการ">' +
      "<span>แสดง " + nf(pg.from + 1) + "–" + nf(Math.min(pg.from + PICK_PAGE_SIZE, pg.total)) + " จาก " + nf(pg.total) + " รายการ</span>" +
      '<button class="pg-btn" type="button" data-act="pk-page" data-page="' + (PICK_PAGE - 1) + '"' + (PICK_PAGE <= 1 ? " disabled" : "") + ">ก่อนหน้า</button>" +
      '<span class="pg-now">หน้า ' + PICK_PAGE + " / " + pg.pages + "</span>" +
      '<button class="pg-btn" type="button" data-act="pk-page" data-page="' + (PICK_PAGE + 1) + '"' + (PICK_PAGE >= pg.pages ? " disabled" : "") + ">ถัดไป</button>" +
      "</div>";
  }
  function pickSlice(list) {
    var pages = Math.max(1, Math.ceil(list.length / PICK_PAGE_SIZE));
    PICK_PAGE = Math.min(Math.max(1, PICK_PAGE), pages);
    var from = (PICK_PAGE - 1) * PICK_PAGE_SIZE;
    return { items: list.slice(from, from + PICK_PAGE_SIZE), from: from, pages: pages, total: list.length };
  }

  function pickListPanel(rows) {
    var list = pickListRows(rows), pg = pickSlice(list);
    var opts = PK_RES_OPTS.map(function (o) {
      return '<option value="' + o.v + '"' + (PICK_LIST.res === o.v ? " selected" : "") + ">" + o.t + "</option>";
    }).join("");
    return '<div class="panel" id="pkList">' +
      '<div class="sec-title"><h2>รายการส่งเบิก (ไม่มีสินค้า / ส่งพ่นสี)</h2><span>ตามตัวกรองด้านบน · อ่านอย่างเดียว — แก้ไขที่ไฟล์สถานะการส่งเบิกสินค้า</span></div>' +
      '<div class="filters">' +
        '<div class="fld"><label for="pkRes">ผล</label><select id="pkRes">' + opts + "</select></div>" +
        '<div class="fld"><label for="pkQ">ค้นหา</label><input id="pkQ" type="search" value="' + esc(PICK_LIST.q) + '" placeholder="Ticket, SKU, เหตุผล, Platform…"></div>' +
        '<div class="count" id="pkCount" role="status" aria-live="polite">แสดง ' + nf(list.length) + " จาก " + nf(rows.length) + " รายการ</div>" +
      "</div>" +
      '<div class="tbl-scroll"><table id="tblPick" class="tbl-compact"><thead><tr>' +
        '<th class="num">#</th><th>รอบวันที่เบิก</th><th>เลขที่เอกสาร (Ticket)</th><th>Platform / Onsite</th><th>ประเภท</th>' +
        '<th>ระบุ SKU 1 / เหตุผล</th><th>วันที่แพ็ก</th><th>สถานะ</th><th class="num">วันทำการ</th><th>ผล</th>' +
      "</tr></thead><tbody>" + pickRowsHtml(rows.length, pg.items, pg.from) + "</tbody></table></div>" +
      pickPager(pg) + "</div>";
  }

  function renderPickRows() {
    var tb = document.querySelector("#tblPick tbody");
    if (!tb) return;
    var rows = pickFilteredRows();
    pickStats(rows, pickFilteredBase());
    var list = pickListRows(rows), pg = pickSlice(list);
    tb.innerHTML = pickRowsHtml(rows.length, pg.items, pg.from);
    var c = document.getElementById("pkCount");
    if (c) c.textContent = "แสดง " + nf(list.length) + " จาก " + nf(rows.length) + " รายการ";
    var old = document.getElementById("pkPager"), html = pickPager(pg);
    if (old) { if (html) old.outerHTML = html; else old.parentNode.removeChild(old); }
    else if (html) { var host = document.getElementById("pkList"); if (host) host.insertAdjacentHTML("beforeend", html); }
  }

  function renderPickDash() {
    var root = document.getElementById("pkRoot");
    if (!root) return;
    destroyCharts();
    root.innerHTML = pickDashHtml();
    if (currentView === "kpi3") { renderPickChart(); countUp(root); }
  }

  function wirePickFilters() {
    if (PICK_WIRED) return;
    PICK_WIRED = true;
    var MAP = { pkFrom: "from", pkTo: "to", pkKind: "kind", pkPlat: "platform" };
    document.addEventListener("change", function (e) {
      var id = e.target && e.target.id;
      if (MAP[id]) { PICK_FILTER[MAP[id]] = e.target.value; PICK_PAGE = 1; renderPickDash(); }
      else if (id === "pkRes") { PICK_LIST.res = e.target.value; PICK_PAGE = 1; renderPickRows(); }
    });
    document.addEventListener("input", function (e) {
      if (e.target && e.target.id === "pkQ") { PICK_LIST.q = e.target.value; PICK_PAGE = 1; renderPickRows(); }
    });
    document.addEventListener("click", function (e) {
      var el = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
      if (!el) return;
      var act = el.getAttribute("data-act");
      if (act === "pk-page") {
        e.preventDefault();
        var pg = parseInt(el.getAttribute("data-page"), 10);
        if (isFinite(pg)) { PICK_PAGE = pg; renderPickRows(); }
      } else if (act === "pk-kind" || act === "pk-plat") {
        e.preventDefault();
        var key = act === "pk-kind" ? "kind" : "platform";
        var v = el.getAttribute(act === "pk-kind" ? "data-kind" : "data-plat");
        PICK_FILTER[key] = PICK_FILTER[key] === v ? "" : v;
        PICK_PAGE = 1;
        renderPickDash();
      } else if (act === "pk-clear") {
        e.preventDefault();
        PICK_FILTER.from = PICK_FILTER.to = PICK_FILTER.kind = PICK_FILTER.platform = "";
        PICK_PAGE = 1;
        renderPickDash();
      } else if (act === "pick-cfg") {
        e.preventDefault();
        openPickConfigModal();
      }
    });
  }

  /* ---------- ตั้งเป้าหมาย KPI ข้อ 2 ---------- */
  function openAllocConfigModal() {
    showFormErr("alCfgErr", "");
    setVal("alTarget", allocTarget());
    openModal("mAllocCfg");
    setTimeout(function () { var el = document.getElementById("alTarget"); if (el) { el.focus(); el.select(); } }, 50);
  }

  function submitAllocConfig() {
    var btn = document.getElementById("alCfgSave");
    var raw = getVal("alTarget"), t = raw === "" ? NaN : Number(raw);
    if (!isFinite(t)) return showFormErr("alCfgErr", "กรุณากรอกเป้าหมาย KPI เป็นตัวเลข");
    if (t < 0 || t > 100) return showFormErr("alCfgErr", "เป้าหมาย KPI ต้องอยู่ระหว่าง 0–100%");
    if (!hasServer()) return showFormErr("alCfgErr", "การบันทึกใช้ไม่ได้ — ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ (ตรวจ API_URL ใน config.js)");
    showFormErr("alCfgErr", "");
    busy(btn, true, "กำลังบันทึก…");
    RUN()
      .withSuccessHandler(function (data) {
        busy(btn, false); closeModals();
        if (data && data.meta) { D = data; renderAll(); }
        toast("บันทึกเป้าหมาย KPI ข้อ 2 เป็น ≥ " + pct(t, 1) + " แล้ว");
      })
      .withFailureHandler(function (err) {
        busy(btn, false);
        showFormErr("alCfgErr", (err && err.message) ? err.message : String(err));
      })
      .saveAllocConfig(t);
  }

  function openPickConfigModal() {
    showFormErr("pkCfgErr", "");
    if (!PICK() || !PICK().ok) { toast("ยังเปิดไฟล์สถานะการส่งเบิกสินค้าไม่ได้"); return; }
    setVal("pkTarget", pickTarget() === null ? "" : pickTarget());
    openModal("mPickCfg");
    setTimeout(function () { var el = document.getElementById("pkTarget"); if (el) { el.focus(); el.select(); } }, 50);
  }

  function submitPickConfig() {
    var btn = document.getElementById("pkCfgSave");
    var raw = getVal("pkTarget"), t = raw === "" ? NaN : Number(raw);
    if (!isFinite(t)) return showFormErr("pkCfgErr", "กรุณากรอกเป้าหมาย KPI เป็นตัวเลข");
    if (t < 0 || t > 100) return showFormErr("pkCfgErr", "เป้าหมาย KPI ต้องอยู่ระหว่าง 0–100%");
    if (!hasServer()) return showFormErr("pkCfgErr", "การบันทึกใช้ไม่ได้ — ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ (ตรวจ API_URL ใน config.js)");
    showFormErr("pkCfgErr", "");
    busy(btn, true, "กำลังบันทึก…");
    RUN()
      .withSuccessHandler(function (data) {
        busy(btn, false); closeModals();
        if (data && data.meta) { D = data; renderAll(); }
        toast("บันทึกเป้าหมาย KPI ข้อ 3 เป็น " + pct(t, 1) + " แล้ว");
      })
      .withFailureHandler(function (err) {
        busy(btn, false);
        showFormErr("pkCfgErr", (err && err.message) ? err.message : String(err));
      })
      .savePickConfig(t);
  }

  function renderPickChart() {
    var p = PICK();
    if (!p || !p.ok || typeof Chart === "undefined") return;
    var s = pickStats(pickFilteredRows(), pickFilteredBase());

    if (document.getElementById("pkDonut")) {
      var empty = !(s.pass + s.fail + s.wait);
      mountChart("pkDonut", {
        type: "doughnut",
        data: {
          labels: ["ผ่าน", "ไม่ผ่าน", "รอแพ็ก"],
          datasets: [{
            data: empty ? [1] : [s.pass, s.fail, s.wait],
            backgroundColor: empty ? ["#e1e8e3"] : ["#10b981", "#ef4444", "#f59e0b"],
            borderColor: "#fff", borderWidth: 2, hoverOffset: 4
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: "74%",
          plugins: {
            legend: { display: false },
            tooltip: empty ? { enabled: false } : Object.assign({}, TIP, {
              callbacks: { label: function (c) { return " " + c.label + ": " + nf(c.parsed) + " รายการ"; } }
            })
          }
        }
      });
    }

    var el = document.getElementById("pickKpiChart");
    if (!el || !s.months.length) return;
    var ms = s.months;
    var r1 = function (v) { return v === null ? null : Math.round(v * 10) / 10; };
    mountChart("pickKpiChart", {
      type: "bar",
      data: {
        labels: ms.map(function (m) { return m.label; }),
        datasets: [
          { type: "line", label: "อัตราผ่านรวม", data: ms.map(function (m) { return r1(m.rate); }), yAxisID: "y1",
            borderColor: "#15803d", backgroundColor: "#15803d", borderWidth: 2.5, pointRadius: 4, pointHoverRadius: 6,
            pointBackgroundColor: "#fff", pointBorderWidth: 2, tension: .25, spanGaps: true, order: 0 },
          { type: "line", label: "ไม่มีสินค้า %", data: ms.map(function (m) { return r1(m.rateN); }), yAxisID: "y1",
            borderColor: "#0e7490", backgroundColor: "#0e7490", borderWidth: 1.5, borderDash: [5, 4], pointRadius: 2.5,
            tension: .25, spanGaps: true, order: 0 },
          { type: "line", label: "ส่งพ่นสี %", data: ms.map(function (m) { return r1(m.rateP); }), yAxisID: "y1",
            borderColor: "#b45309", backgroundColor: "#b45309", borderWidth: 1.5, borderDash: [5, 4], pointRadius: 2.5,
            tension: .25, spanGaps: true, order: 0 },
          { label: "ผ่าน", data: ms.map(function (m) { return m.pass; }), yAxisID: "y", stack: "n",
            backgroundColor: "rgba(22,163,74,.75)", borderRadius: 4, maxBarThickness: 26, order: 1 },
          { label: "ไม่ผ่าน", data: ms.map(function (m) { return m.fail; }), yAxisID: "y", stack: "n",
            backgroundColor: "rgba(239,68,68,.72)", borderRadius: 4, maxBarThickness: 26, order: 1 }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        layout: { padding: { top: 6, right: 4 } },
        scales: {
          y: { beginAtZero: true, stacked: true, grid: GRID, border: { display: false },
               ticks: { font: { size: 11 }, color: "#5a6a61", precision: 0 } },
          y1: { position: "right", min: 0, max: 100, grid: { drawOnChartArea: false }, border: { display: false },
                ticks: { font: { size: 11 }, color: "#5a6a61", stepSize: 25, callback: function (v) { return v + "%"; } } },
          x: Object.assign({}, AXIS, { stacked: true })
        },
        plugins: {
          legend: LEGEND,
          tooltip: Object.assign({}, TIP, {
            callbacks: {
              label: function (c) {
                if (c.dataset.type === "line") return " " + c.dataset.label.replace(" %", "") + ": " + (c.parsed.y === null ? "—" : pct(c.parsed.y, 1));
                return " " + c.dataset.label + ": " + nf(c.parsed.y) + " รายการ";
              },
              afterBody: function (items) {
                var m = ms[items[0].dataIndex];
                return ["รอบเบิกในเดือนนี้ " + nf(m.base) + " รายการ · รอแพ็ก " + nf(m.wait)];
              }
            }
          })
        }
      }
    });
  }

  function stockCtrlBody() {
    var s = STOCKCTRL();
    if (!s || !s.ok) {
      return '<div class="panel"><div class="empty">' +
        "<b>ยังไม่มีข้อมูล KPI Stock Control</b><br>" +
        esc((s && s.reason) || 'ไม่พบแท็บ "KPI Stock Control" — import ไฟล์ KPI Stock Control.csv เป็นแท็บชื่อนี้ (หัวตารางแถว 1, ข้อมูลเริ่มแถว 2)') +
        "</div></div>";
    }
    var T = s.target || 5;
    var months = s.months || [];
    var rows = months.map(function (m) {
      var stCls = m.status === "ผ่าน" ? "pass" : (m.status === "ไม่ผ่าน" ? "fail" : "pending");
      var editBtn = m.row
        ? '<button class="ico-btn" type="button" data-act="edit-stockctrl" data-row="' + m.row +
            '" data-month="' + esc(m.month) + '" title="แก้ไขจำนวนของ ' + esc(m.month) + '"' +
            ' aria-label="แก้ไขจำนวนของ ' + esc(m.month) + '">' +
            '<svg aria-hidden="true" focusable="false" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L18.5 9.5l-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/></svg>' +
          "</button>"
        : '<span class="dim">—</span>';
      return "<tr>" +
        "<td><b>" + esc(m.label) + "</b></td>" +
        '<td class="num">' + nf(m.issued) + "</td>" +
        '<td class="num">' + nf(m.short) + "</td>" +
        '<td class="num">' + pct(m.kpi, 2) + "</td>" +
        '<td><span class="pill ' + stCls + '">' + esc(m.status || "—") + "</span></td>" +
        '<td class="acts">' + editBtn + "</td>" +
        "</tr>";
    }).join("");
    var t = s.totals || {};
    var totalRow = '<tr style="border-top:2px solid var(--line)">' +
      "<td><b>รวม/YTD</b></td>" +
      '<td class="num"><b>' + nf(t.issued) + "</b></td>" +
      '<td class="num"><b>' + nf(t.short) + "</b></td>" +
      '<td class="num" style="font-weight:700' + (t.kpi !== null && !t.isPass ? ";color:var(--fail-ink)" : "") + '">' +
        pct(t.kpi, 2) + "</td>" +
      '<td><span class="pill ' + (t.status === "ผ่าน" ? "pass" : (t.status === "ไม่ผ่าน" ? "fail" : "pending")) + '">' + esc(t.status || "—") + "</span></td>" +
      "<td></td>" +
      "</tr>";
    var head = '<tr><th>เดือน</th><th class="num">จำนวนรายการเบิกทั้งหมด</th>' +
      '<th class="num">จำนวนรายการที่ไม่มีสินค้าส่ง</th><th class="num">อัตราของขาด (KPI)</th>' +
      "<th>สถานะ</th><th class=\"acth\">จัดการ</th></tr>";
    return '<div class="panel">' +
      '<div class="sec-title"><h2>สรุปผลรายเดือน</h2>' +
        "<span>อัตราของขาด = ไม่มีสินค้าส่ง ÷ เบิกทั้งหมด × 100 · เป้าหมาย " + pct(t.target, 1) + "</span>" +
      '</div>' +
      '<p class="tbl-hint">กดปุ่ม <b>แก้ไข</b> ท้ายแถวเพื่ออัปเดต <b>จำนวนรายการเบิกทั้งหมด</b> และ ' +
        "<b>จำนวนรายการที่ไม่มีสินค้าส่ง</b> — คอลัมน์ KPI และสถานะจะคำนวณใหม่ให้อัตโนมัติ</p>" +
      '<div class="tbl-scroll"><table id="tblStockCtrl" class="tbl-compact"><thead>' + head + "</thead><tbody>" +
        (rows || "") + totalRow + "</tbody></table></div>" +
      "</div>";
  }

  function stockCtrlTarget() {
    var s = STOCKCTRL();
    if (!s || s.target === null || s.target === undefined || !isFinite(s.target)) return 5;
    return s.target;
  }

  function renderStockCtrlChart() {
    var s = STOCKCTRL();
    var el = document.getElementById("stockCtrlKpiChart");
    if (!s || !s.ok || !el || typeof Chart === "undefined") return;
    var ms = s.months || [];
    if (!ms.length) return;
    var target = stockCtrlTarget();
    var labels = ms.map(function (m) { return m.label; });
    var kpiVals = ms.map(function (m) { return m.kpi === null ? null : Math.round(m.kpi * 100) / 100; });
    var targetVals = ms.map(function () { return target; });
    if (!document.getElementById("stockCtrlKpiChart")) return;
    mountChart("stockCtrlKpiChart", {
      type: "line",
      data: {
        labels: labels,
        datasets: [
          { label: "KPI (%)", data: kpiVals, borderColor: "#15803d", backgroundColor: "rgba(21,128,61,.12)", borderWidth: 2.5, pointRadius: 4, pointHoverRadius: 6, tension: .25, spanGaps: false, fill: "origin" },
          { label: "เป้าหมาย " + pct(target, 1), data: targetVals, borderColor: "#b45309", borderWidth: 1.6, borderDash: [6, 5], pointRadius: 0, pointHoverRadius: 0, fill: false }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        layout: { padding: { top: 6, right: 4 } },
        scales: {
          y: { min: 0, grid: { color: "#e9efeb" }, border: { display: false }, ticks: { font: { size: 11 }, color: "#656b73", callback: function (v) { return v + "%"; } } },
          x: { grid: { display: false }, border: { color: "#e1e8e3" }, ticks: { font: { size: 11.5 } } }
        },
        plugins: { legend: { position: "top", align: "end", labels: { boxWidth: 11, font: { size: 11.5 }, usePointStyle: true, padding: 14 } } }
      }
    });
  }


  /* ---------- การ์ดกลาง: ใช้ร่วมกันทุกหน้า ---------- */
  function cardHtml(mt, y, m, n, tag) {
    var v = mt.v(y, m, n);
    var d = mt.d ? mt.d(y, m, n) : "";
    var k = (typeof mt.k === "function") ? mt.k(y, m, n) : mt.k;
    return '<div class="card' + (mt.accent ? " accent" : "") + '">' +
      '<div class="k">' + esc(k) +
        (tag ? ' <span class="tag">' + esc(tag) + "</span>" : "") + "</div>" +
      '<div class="v' + (mt.raw ? " sm" : "") + '">' + (mt.raw ? v : esc(v)) + "</div>" +
      '<div class="d">' + d + "</div></div>";
  }

  function blockHd(b) {
    return '<div class="kpiblock-hd"><span class="no">ข้อ ' + b.no + "</span>" +
      "<h2>" + esc(b.title) + "</h2>" +
      (b.note ? '<span class="note">' + esc(b.note) + "</span>" : "") +
      (b.link && b.link() ? '<a class="btn-ghost hd-link" href="' + esc(b.link()) + '" target="_blank" rel="noopener">' +
        '<svg aria-hidden="true" focusable="false" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>' +
        esc(b.linkLabel || "เปิดชีต") + "</a>" : "") +
      (b.cfgAct ? '<button class="btn-ghost hd-cfg" type="button" data-act="' + b.cfgAct + '">ตั้งเป้าหมาย</button>' : "") +
      "</div>";
  }

  function blockCards(b, y, m, n) {
    var cards = b.metrics.map(function (mt) { return cardHtml(mt, y, m, n); }).join("");
    return '<div class="cards">' + cards + "</div>";
  }

  /* ---------- หน้าแรก: ทุกข้อมีน้ำหนักเท่ากัน (การ์ด 5 ใบ + ตาราง KPI × เดือน) ----------
     คำนวณจากฟังก์ชันเดิมของแต่ละข้อ → ตัวเลขบนหน้าแรกตรงกับหน้าข้อนั้นเสมอ */

  /* ปี + เดือน (1–12) → "yyyy-MM" (รับ พ.ศ. ได้) · ค่าไม่ถูกต้อง = null */
  function dashYm(y, m) {
    y = Number(y); m = Number(m);
    if (!isFinite(y) || !y || !isFinite(m) || m < 1 || m > 12) return null;
    if (y > 2400) y -= 543;
    return y + "-" + (m < 10 ? "0" : "") + m;
  }
  /* สถานะข้อความจากเซิร์ฟเวอร์ → pass / fail / none */
  function dashState(status) {
    return status === "ผ่าน" ? "pass" : (status === "ไม่ผ่าน" ? "fail" : "none");
  }
  /* อัตราที่ยิ่งต่ำยิ่งดี (เช่น % งานช้า) เทียบเป้า — ไม่เกินเป้า = ผ่าน */
  function dashLowState(v, t) {
    if (v === null || v === undefined || !isFinite(v) || t === null || t === undefined || !isFinite(t)) return "none";
    return v <= t + 1e-9 ? "pass" : "fail";
  }
  /* ข้อ 2: ตัวหาร = FG ของปีรายงาน (rowCount นับทุกปี — ใช้เมื่อแคชเก่าไม่มี yearRowCount) */
  function allocBase(a) { return a.yearRowCount || a.rowCount || 0; }
  function allocLateRate(a) { var b = allocBase(a); return b ? a.lateCount / b * 100 : null; }
  /* KPI ข้อ 2 = % ทันเวลา (DAT ≤ 2 วัน) = 100 − % งานช้า (ตกลงกับผู้ใช้ 17/12/2569: เป้าไม่ต่ำกว่า 90%) */
  function allocOnTimeRate(a) { var b = allocBase(a); return b ? (b - a.lateCount) / b * 100 : null; }
  /* เป้าข้อ 2 (% ทันเวลาขั้นต่ำ) จากเซิร์ฟเวอร์ · แคชเก่าไม่มีค่า = 90 */
  function allocTarget() {
    var a = D.alloc;
    return (a && a.target !== null && a.target !== undefined && isFinite(a.target)) ? a.target : 90;
  }
  /* อัตราผ่าน (ยิ่งสูงยิ่งดี) เทียบเป้า */
  function dashRateState(v, t) {
    if (v === null || v === undefined || !isFinite(v) || t === null || t === undefined || !isFinite(t)) return "none";
    return v >= t ? "pass" : "fail";
  }
  /* รวมชุดข้อมูลรายเดือนของทุกข้อเป็นตาราง: คอลัมน์ = ทุกเดือนที่มีข้อมูล (เก่า→ใหม่) */
  function dashMatrix(series) {
    var seen = {}, keys = [];
    series.forEach(function (s) {
      (s.months || []).forEach(function (c) {
        if (c && c.key && !seen[c.key]) { seen[c.key] = 1; keys.push(c.key); }
      });
    });
    keys.sort();
    var cols = keys.map(function (k) {
      var y = +k.slice(0, 4), m = +k.slice(5, 7);
      return { key: k, label: monthShort(m) + " " + String((y + 543) % 100) };
    });
    var rows = series.map(function (s) {
      var by = {};
      (s.months || []).forEach(function (c) { if (c && c.key) by[c.key] = c; });
      return {
        no: s.no, name: s.name, target: s.target,
        cells: keys.map(function (k) { return by[k] || null; }),
        total: s.total || null
      };
    });
    return { cols: cols, rows: rows };
  }

  function dashKpis() {
    var out = [];
    var meta = D.meta || {};

    /* ข้อ 1 — %เสียหาย (ยิ่งต่ำยิ่งดี) */
    var y = D.year, t1 = targetPct();
    out.push(y ? {
      no: 1, name: "เสียหาย WH", view: "kpi1",
      value: pct(y.kpi, 4), st: dashState(y.status), stText: y.status || "—", stCls: ST_CLASS[y.status] || "pending",
      target: t1 === null ? "ยังไม่ได้ตั้งเป้าหมาย" : "เป้า ≤ " + pct(t1, 3),
      detail: "เสียหายรวม " + nf(y.totalDamage) + " ชิ้น · " + nf(y.monthsWithDamage) + "/" + (D.months || []).length + " เดือนมีความเสียหาย",
      months: (D.months || []).filter(function (r) { return r.kpi !== null && r.kpi !== undefined; }).map(function (r) {
        return { key: dashYm(r.year || meta.year, r.month), v: pct(r.kpi, 3), st: dashState(r.status) };
      }),
      total: { v: pct(y.kpi, 3), st: dashState(y.status) }
    } : dashNoData(1, "เสียหาย WH", "kpi1", "โหลดข้อมูลข้อ 1 ไม่สำเร็จ"));

    /* ข้อ 2 — % ทันเวลา DAT ≤ 2 วัน = (FG − ช้า) ÷ FG ทั้งหมด (ยิ่งสูงยิ่งดี) · เป้า ≥ ALLOC_KPI_TARGET (ค่าเริ่มต้น 90%) */
    var a = A();
    if (a && a.ok) {
      var t2 = allocTarget();
      var base2 = allocBase(a);
      var r2 = allocOnTimeRate(a);
      var st2 = dashRateState(r2, t2);
      out.push({
        no: 2, name: "DAT การจัดสินค้า", view: "kpi2",
        value: pct(r2, 1), st: st2, stText: r2 === null ? "ไม่มีข้อมูล" : (st2 === "pass" ? "ผ่าน" : "ไม่ผ่าน"),
        target: "เป้า ≥ " + pct(t2, 1),
        detail: "ทันเวลา DAT ≤ 2 วัน (FG) " + nf(base2 - a.lateCount) + " จาก " + nf(base2) + " รายการ",
        months: (a.months || []).filter(function (mo) { return mo.totalRows > 0; }).map(function (mo) {
          var v = (mo.totalRows - ((mo.FG && mo.FG.total) || 0)) / mo.totalRows * 100;
          return { key: dashYm(a.year || meta.year, mo.month), v: pct(v, 1), st: dashRateState(v, t2) };
        }),
        total: { v: pct(r2, 1), st: st2 }
      });
    } else out.push(dashNoData(2, "DAT การจัดสินค้า", "kpi2", "ยังไม่มีข้อมูลการจัดสินค้า"));

    /* ข้อ 3 — อัตราผ่าน (ฐาน = ทุกรายการเบิก, ไม่กรอง) */
    var p = PICK();
    if (p && p.ok) {
      var s3 = pickStats(p.rows || [], pickAllBase()), t3 = pickTarget();
      out.push({
        no: 3, name: "ส่งเบิกสินค้า", view: "kpi3",
        value: pct(s3.rate, 1), st: dashRateState(s3.rate, t3),
        stText: t3 === null ? "รอตั้งเป้าหมาย" : (dashRateState(s3.rate, t3) === "pass" ? "ผ่าน" : (s3.rate === null ? "ไม่มีข้อมูล" : "ไม่ผ่าน")),
        target: t3 === null ? "ยังไม่ได้ตั้งเป้าหมาย" : "เป้า ≥ " + pct(t3, 1),
        detail: "ไม่ผ่าน " + nf(s3.fail) + " จาก " + nf(s3.base) + " รายการเบิก",
        months: s3.months.filter(function (x) { return x.rate !== null; }).map(function (x) {
          return { key: x.key, v: pct(x.rate, 1), st: dashRateState(x.rate, t3) };
        }),
        total: { v: pct(s3.rate, 1), st: dashRateState(s3.rate, t3) }
      });
    } else out.push(dashNoData(3, "ส่งเบิกสินค้า", "kpi3", "เปิดไฟล์สถานะการส่งเบิกสินค้าไม่ได้"));

    /* ข้อ 4 — อัตราผ่านรถรอซ่อม */
    var g = AGING();
    if (g && g.ok) {
      var s4 = repairStats(g.rows || []), t4 = agingTarget();
      out.push({
        no: 4, name: "รถรอซ่อม", view: "kpi4",
        value: pct(s4.rate, 1), st: dashRateState(s4.rate, t4),
        stText: t4 === null ? "รอตั้งเป้าหมาย" : (s4.rate === null ? "ไม่มีข้อมูล" : (dashRateState(s4.rate, t4) === "pass" ? "ผ่าน" : "ไม่ผ่าน")),
        target: t4 === null ? "ยังไม่ได้ตั้งเป้าหมาย" : "เป้า ≥ " + pct(t4, 1),
        detail: "ไม่ผ่าน " + nf(s4.fail) + " จากรถเข้า " + nf(s4.base) + " คัน (ค้างเกิน " + repairKpiDays() + " วัน " + nf(s4.failOpen) + ")",
        months: s4.months.filter(function (x) { return x.rate !== null; }).map(function (x) {
          return { key: x.key, v: pct(x.rate, 1), st: dashRateState(x.rate, t4) };
        }),
        total: { v: pct(s4.rate, 1), st: dashRateState(s4.rate, t4) }
      });
    } else out.push(dashNoData(4, "รถรอซ่อม", "kpi4", "เปิดไฟล์บันทึกรายการรถรอซ่อมไม่ได้"));

    /* ข้อ 5 — อัตราของขาด (ยิ่งต่ำยิ่งดี) */
    var sc = STOCKCTRL();
    if (sc && sc.ok && sc.totals && sc.totals.issued) {
      var t5 = stockCtrlTarget();
      out.push({
        no: 5, name: "Stock Control", view: "kpi5",
        value: pct(sc.totals.kpi, 2), st: dashState(sc.totals.status), stText: sc.totals.status || "—",
        stCls: ST_CLASS[sc.totals.status] || "pending",
        target: "เป้า ≤ " + pct(t5, 1),
        detail: "ไม่มีสินค้าส่ง " + nf(sc.totals.short) + " จากเบิก " + nf(sc.totals.issued) + " รายการ (YTD)",
        months: (sc.months || []).filter(function (m) { return m.kpi !== null && m.kpi !== undefined; }).map(function (m) {
          return { key: dashYm(sc.year || meta.year, dashMonthNo(m.month)), v: pct(m.kpi, 2), st: dashState(m.status) };
        }),
        total: { v: pct(sc.totals.kpi, 2), st: dashState(sc.totals.status) }
      });
    } else out.push(dashNoData(5, "Stock Control", "kpi5", (sc && sc.ok) ? "ยังไม่มีข้อมูลเดือนนี้" : "ยังไม่มีแท็บ “KPI Stock Control”"));

    out.forEach(function (k) {
      if (!k.stCls) k.stCls = k.st === "pass" ? "pass" : (k.st === "fail" ? "fail" : (k.stText === "รอตั้งเป้าหมาย" ? "notarget" : "pending"));
    });
    return out;
  }
  function dashNoData(no, name, view, why) {
    return { no: no, name: name, view: view, value: "—", st: "none", stText: "ไม่มีข้อมูล", stCls: "pending",
      target: "", detail: why, months: [], total: null };
  }
  /* ชื่อเดือนไทยย่อ ("ม.ค.") → 1–12 · ตรงทั้งคำก่อน แล้วค่อย "มีคำนี้อยู่" */
  function dashMonthNo(name) {
    var s = String(name || "").trim();
    var i = TH_MON.indexOf(s);
    if (i < 0) for (var j = 0; j < TH_MON.length; j++) { if (s.indexOf(TH_MON[j]) >= 0) { i = j; break; } }
    return i < 0 ? null : i + 1;
  }

  function renderDashSummary(ks) {
    var el = document.getElementById("dashSummary");
    if (!el) return;
    var withT = ks.filter(function (k) { return k.st !== "none"; });
    var pass = withT.filter(function (k) { return k.st === "pass"; });
    var fail = withT.filter(function (k) { return k.st === "fail"; });
    var yr = (D.meta && D.meta.year) ? " ปี " + esc(String(D.meta.year)) : "";
    el.innerHTML = '<div class="dash-sum" role="status">' +
      '<span class="ds-main">ภาพรวม KPI' + yr + " — ผ่านเป้า <b>" + pass.length + "</b> จาก <b>" + withT.length + "</b> ข้อที่วัดผลได้</span>" +
      (fail.length ? '<span class="ds-fail">ต้องติดตาม: ' + fail.map(function (k) { return "ข้อ " + k.no + " " + esc(k.name); }).join(" · ") + "</span>" : "") +
      "</div>";
  }

  function renderDashCards(ks) {
    var el = document.getElementById("dashCards");
    if (!el) return;
    el.innerHTML = ks.map(function (k) {
      return '<button type="button" class="card dkpi dk-' + k.st + '" data-act="go-view" data-view="' + k.view + '"' +
        ' aria-label="ข้อ ' + k.no + " " + esc(k.name) + " " + esc(k.value) + " " + esc(k.stText) + ' — ดูรายละเอียด">' +
        '<span class="k"><span class="tag">ข้อ ' + k.no + "</span>" + esc(k.name) + "</span>" +
        '<span class="v' + (k.st === "fail" ? " v-fail" : "") + '">' + esc(k.value) + "</span>" +
        '<span class="dk-row"><span class="pill ' + k.stCls + '">' + esc(k.stText) + "</span>" +
          (k.target ? '<span class="dk-t">' + esc(k.target) + "</span>" : "") + "</span>" +
        '<span class="d">' + esc(k.detail) + "</span>" +
        '<span class="dk-go" aria-hidden="true">ดูรายละเอียด →</span>' +
        "</button>";
    }).join("");
  }

  function renderDashMatrix(ks) {
    var tbl = document.getElementById("tblDashMatrix");
    if (!tbl) return;
    var mx = dashMatrix(ks);
    var ST_TXT = { pass: "ผ่าน", fail: "ไม่ผ่าน" };
    function cell(c) {
      if (!c) return '<td class="num zero">·</td>';
      var sr = ST_TXT[c.st] ? '<span class="vh"> ' + ST_TXT[c.st] + "</span>" : "";
      return '<td class="num dm-' + (c.st || "none") + '">' + esc(c.v) + sr + "</td>";
    }
    tbl.querySelector("thead tr").innerHTML = "<th>KPI</th>" +
      mx.cols.map(function (c) { return '<th class="num">' + esc(c.label) + "</th>"; }).join("") +
      '<th class="num dm-year">ทั้งปี</th>';
    tbl.querySelector("tbody").innerHTML = mx.rows.map(function (r) {
      return "<tr><td><b>ข้อ " + r.no + "</b> " + esc(r.name) +
          (r.target ? '<div class="dim dm-tg">' + esc(r.target) + "</div>" : "") + "</td>" +
        r.cells.map(cell).join("") +
        cell(r.total).replace("<td class=\"num", "<td class=\"num dm-year") + "</tr>";
    }).join("");
  }

  function renderDash() {
    var ks = dashKpis();
    renderDashSummary(ks);
    renderDashCards(ks);
    renderDashMatrix(ks);
  }

  function renderKpiBlocks() {
    var y = D.year;
    var m = D.meta || {};
    var n = (D.months || []).length;

    /* ---- ยังโหลดไม่เสร็จ (เปิดหน้าโดยไม่มีแคช) → แสดงสถานะกำลังโหลดทุกหน้า ---- */
    if (isLoading()) {
      var hero = document.getElementById("dashSummary");
      if (hero) hero.innerHTML = LOADING_HTML;
      var dc = document.getElementById("dashCards");
      if (dc) dc.innerHTML = "";
      var dmx = document.getElementById("tblDashMatrix");
      if (dmx) { dmx.querySelector("thead tr").innerHTML = ""; dmx.querySelector("tbody").innerHTML = ""; }
      KPI_BLOCKS.forEach(function (b) {
        var el = document.getElementById(b.fullId);
        if (el) el.innerHTML = LOADING_HTML;
      });
      return;
    }

    /* ---- หน้าแรก: แถบสรุป + การ์ด 5 ข้อ + ตาราง KPI × เดือน ---- */
    renderDash();

    /* ---- หน้าที่เจาะแต่ละข้อ ----
       ข้อ 1 ใช้การ์ดสรุป 4 ใบของตัวเองที่ #cards1 (renderCardsInto) แทนชุดการ์ดของบล็อก */
    KPI_BLOCKS.forEach(function (b) {
      var el = document.getElementById(b.fullId);
      if (!el) return;
      if (b.needsYear && !y) { el.innerHTML = ""; return; }
      var cards = (b.no === 1 || b.noCards) ? "" : blockCards(b, y, m, n);
      var body = b.body ? b.body(y, m, n) : "";
      el.innerHTML = '<div class="kpiblock">' + blockHd(b) + cards + body + "</div>";
    });
  }

  /* ---------- เดือนล่าสุดที่มียอดสต็อกจริง ---------- */
  function latestMonthWithStock() {
    var ms = D.months || [];
    for (var i = ms.length - 1; i >= 0; i--) {
      if (ms[i].stock !== null && ms[i].stock !== undefined) return ms[i];
    }
    return null;
  }

  /* ---------- การ์ดสรุปหน้าข้อ 1 (KPI ทั้งปี · เป้าหมาย · เดือนล่าสุด · เสียหายรวม) ---------- */
  function renderCardsInto(targetId) {
    var y = D.year;
    var el = document.getElementById(targetId);
    var warnEl = document.getElementById("kpi1Warn");
    if (!el) return;
    if (!y) { el.innerHTML = ""; if (warnEl) warnEl.innerHTML = ""; return; }
    var m = D.meta || {};
    var n = (D.months || []).length;
    var last = latestMonthWithStock();
    var t = targetPct();
    function pill(st) { return '<span class="pill ' + (ST_CLASS[st] || "pending") + '">' + esc(st || "—") + "</span>"; }
    function card(k, v, vCls, d) {
      return '<div class="card"><div class="k">' + esc(k) + "</div>" +
        '<div class="v' + (vCls ? " " + vCls : "") + '">' + v + "</div>" +
        '<div class="d">' + d + "</div></div>";
    }

    var cards = [
      card("KPI ทั้งปี", esc(pct(y.kpi, 4)) + " " + pill(y.status), y.status === "ไม่ผ่าน" ? "v-fail" : "",
        "เสียหาย ÷ สต็อกเฉลี่ย " + nf(y.monthsPositiveStock) + " เดือนที่สต็อก > 0"),
      card("เป้าหมาย KPI", esc(targetText()), "",
        (t === null ? "ยังไม่ได้ตั้ง — ยิ่งต่ำยิ่งดี" : "ไม่เกินค่านี้ = ผ่าน") +
          ' · <button class="linkbtn" type="button" data-act="edit-target">' + (t === null ? "ตั้งเป้าหมาย" : "แก้ไข") + "</button>"),
      last
        ? card("เดือนล่าสุด · " + last.label, esc(pct(last.kpi, 4)) + " " + pill(last.status),
            last.status === "ไม่ผ่าน" ? "v-fail" : "",
            "สต็อก " + nf(last.stock) + " ชิ้น · เสียหาย " + nf(last.damage) + " ชิ้น")
        : card("เดือนล่าสุด", "—", "", "ยังไม่มีเดือนที่กรอกสต็อก"),
      card("เสียหายรวมทั้งปี", nf(y.totalDamage) + '<span class="of"> ชิ้น</span>', "",
        "มีความเสียหาย " + nf(y.monthsWithDamage) + " จาก " + n + " เดือน")
    ];
    el.innerHTML = cards.join("");

    /* เป้าหมายว่าง = ยังประเมินสถานะไม่ได้ — บอกให้ชัด ไม่ปล่อยให้เข้าใจว่า "ไม่ผ่าน" */
    if (warnEl) warnEl.innerHTML = t === null
      ? '<div class="alert warn"><b>ยังประเมินสถานะไม่ได้</b> — ยังไม่ได้ตั้งเป้าหมาย KPI ' +
        'กดปุ่ม <b>ตั้งเป้าหมาย</b> ในการ์ดเป้าหมาย หรือกรอกตัวเลขที่เซลล์ ' + esc(m.targetCell || "B4") +
        ' (เช่น <b>0.5</b> = 0.500% · <b>0</b> = ไม่ยอมให้เสียหายแม้ 1 ชิ้น)</div>'
      : "";
  }

  /* ---------- type cards ---------- */
  function renderTypeCards() {
    var ts = D.typeStats || [];
    var el = document.getElementById("typeCards");
    if (!ts.length) {
      el.innerHTML = '<div class="empty">ไม่มีข้อมูลประเภทความเสียหาย</div>';
      return;
    }
    /* แถบสัดส่วนเทียบกับประเภทที่เสียหายมากที่สุด (ยืดเข้าตอนเปิดหน้า) */
    var maxQty = 0;
    ts.forEach(function (t) { if (t.qty > maxQty) maxQty = t.qty; });
    el.innerHTML = ts.map(function (t, i) {
      return '<button class="tcard" type="button" data-type="' + esc(t.key) + '" aria-pressed="false">' +
        '<span class="dot" style="background:' + PAL[i % PAL.length] + '"></span>' +
        '<span class="txt"><span class="nm" title="' + esc(t.key) + '">' + esc(t.key) + "</span>" +
        '<span class="qt">' + nf(t.count) + " รายการ</span></span>" +
        '<span class="num">' + nf(t.qty) + "</span>" +
        '<span class="tc-bar" aria-hidden="true"><i style="width:' + (maxQty ? (t.qty / maxQty * 100).toFixed(1) : 0) +
          "%;background:" + PAL[i % PAL.length] + '"></i></span></button>';
    }).join("");

    Array.prototype.forEach.call(el.querySelectorAll(".tcard"), function (b) {
      b.addEventListener("click", function () {
        var cur = document.getElementById("fType").value;
        setType(b.getAttribute("data-type") === cur ? "" : b.getAttribute("data-type"));
      });
    });
  }

  /* ---------- monthly table ---------- */
  function renderMonths() {
    var tb = document.querySelector("#tblMonths tbody");
    var ms = D.months || [];
    if (!ms.length) {
      tb.innerHTML = '<tr><td colspan="6" class="empty">ไม่พบข้อมูลสรุปรายเดือน</td></tr>';
      return;
    }
    var t = targetPct();
    tb.innerHTML = ms.map(function (r) {
      var kpiCls = r.kpi === null ? "dim" : (r.isPass ? "" : " style='color:var(--fail-ink);font-weight:600'");
      // แสดงค่าจากชีตเฉพาะเมื่อต่างกันจริง ณ 3 ตำแหน่งที่แสดงผล
      var differ = r.kpiSheet !== null && r.kpi !== null &&
        pct(r.kpiSheet, 3) !== pct(r.kpi, 3);
      // ผลรวมในชีตสรุป (SUMIFS) เทียบกับที่คำนวณซ้ำจากชีทเหตุ
      var dmgNote = r.damageDiffers
        ? '<div class="dim" style="font-size:.75rem">เหตุ: ' + nf(r.damageCalc) + " ชิ้น</div>"
        : "";
      /* สถานะที่แอปคำนวณเองเป็นตัวตัดสิน — ถ้าชีตคำนวณไม่ตรง ให้ชี้ให้เห็นกำกับ */
      var stCls = ST_CLASS[r.status] || "pending";
      var stNote = (r.statusSheet && r.statusSheet !== r.status)
        ? '<div class="dim" style="font-size:.75rem">ชีต: ' + esc(r.statusSheet) + "</div>"
        : "";
      /* เดือนที่สต็อกติดลบ = ตัวเลขใช้ไม่ได้เชิงความหมาย → จางทั้งแถว (ไม่ซ่อน เพราะต้องเห็น) */
      var rowCls = (typeof r.stock === "number" && r.stock < 0) ? ' class="row-flag"' : "";
      /* แยกปีออกได้เพื่อซ่อนเฉพาะบนจอแคบ (ปีมีอยู่แล้วในหัวเรื่อง) */
      var lblParts = String(r.label || "").split(" ");
      var lblMain = lblParts.length > 1 ? lblParts.slice(0, -1).join(" ") : String(r.label || "");
      var lblYear = lblParts.length > 1 ? lblParts[lblParts.length - 1] : "";
      return "<tr" + rowCls + ">" +
        "<td><b>" + esc(lblMain) + (lblYear ? '<span class="yy"> ' + esc(lblYear) + "</span>" : "") + "</b>" +
          (r.flagText ? '<div><span class="pill warn" title="' +
            esc((r.flagNote || r.flags.join(", "))) + '">' + esc(r.flagText) + "</span></div>" : "") +
        "</td>" +
        '<td class="num"' + minusCls(r.stock) + ">" + (r.row
          ? '<button class="stk-edit' + (r.stock === null ? " is-empty" : "") + '" type="button" data-act="edit-stock" data-row="' +
              r.row + '" title="แก้ไขสต็อกสิ้นเดือน ' + esc(r.label) + '" aria-label="แก้ไขสต็อกสิ้นเดือน ' + esc(r.label) + '">' +
              (r.stock === null ? "กรอก" : qtyText(r.stock)) +
              '<svg aria-hidden="true" focusable="false" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L18.5 9.5l-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/></svg>' +
            "</button>"
          : qtyText(r.stock)) + "</td>" +
        '<td class="num" style="' + (r.damage > 0 ? "color:var(--fail-ink);font-weight:600" : "") + '">' + nf(r.damage) + dmgNote + "</td>" +
        '<td class="num"' + kpiCls + ">" + pct(r.kpi, 3) +
          (differ ? '<div class="dim" style="font-size:.75rem">ชีต: ' + pct(r.kpiSheet, 3) + "</div>" : "") +
        "</td>" +
        '<td class="num dim">' + (t === null ? "ยังไม่ได้ตั้ง" : pct(t, 3)) + "</td>" +
        '<td><span class="pill ' + stCls + '">' + esc(r.status || "—") + "</span>" + stNote + "</td>" +
      "</tr>";
    }).join("");
  }

  /* ---------- incidents + filters ---------- */
  function fillSelect(sel, items, allLabel) {
    sel.innerHTML = '<option value="">' + allLabel + "</option>" +
      items.map(function (i) { return '<option value="' + esc(i) + '">' + esc(i) + "</option>"; }).join("");
  }

  function initFilters() {
    var rows = D.incidents || [];
    fillSelect(document.getElementById("fType"), (D.typeStats || []).map(function (t) { return t.key; }), "ทั้งหมด");
    fillSelect(document.getElementById("fSku"), uniq(rows.map(function (r) { return r.sku; })), "ทั้งหมด");
    fillSelect(document.getElementById("fLoc"), uniq(rows.map(function (r) { return r.location; })), "ทั้งหมด");
  }

  function uniq(a) {
    var seen = {}, out = [];
    a.forEach(function (v) {
      v = v === "" ? "—" : v;
      if (!seen[v]) { seen[v] = 1; out.push(v); }
    });
    return out.sort();
  }

  function filtered() {
    var t = document.getElementById("fType").value;
    var s = document.getElementById("fSku").value;
    var l = document.getElementById("fLoc").value;
    var q = document.getElementById("fQ").value.trim().toLowerCase();

    return (D.incidents || []).filter(function (r) {
      if (t && r.type !== t) return false;
      if (s && r.sku !== s) return false;
      if (l && r.location !== l) return false;
      if (q) {
        var hay = [r.container, r.sku, r.product, r.location, r.type, r.cause, r.fix, r.owner, r.note]
          .join(" ").toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function renderIncidents() {
    var rows = filtered();
    var all = D.incidents || [];
    var tb = document.querySelector("#tblInc tbody");

    document.getElementById("fCount").textContent =
      "แสดง " + nf(rows.length) + " จาก " + nf(all.length) + " รายการ · รวม " +
      nf(rows.reduce(function (a, r) { return a + r.qty; }, 0)) + " ชิ้น";

    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="14" class="empty">' +
        (all.length ? "ไม่พบรายการที่ตรงกับตัวกรอง" : "ยังไม่มีรายการในทะเบียนเหตุสินค้าเสียหาย") +
        "</td></tr>";
      return;
    }

    tb.innerHTML = rows.map(function (r, i) {
      return "<tr>" +
        '<td class="num dim">' + (i + 1) + "</td>" +
        '<td class="mono">' + dateText(r.date) + "</td>" +
        '<td class="mono">' + esc(r.container) + "</td>" +
        '<td class="mono">' + esc(r.sku) + "</td>" +
        '<td class="trunc" title="' + esc(r.product) + '">' + esc(r.product) + "</td>" +
        '<td class="num" style="font-weight:600">' + nf(r.qty) + "</td>" +
        "<td>" + esc(r.location) + "</td>" +
        "<td>" + esc(r.type) + "</td>" +
        '<td class="dim">' + (esc(r.cause) || "—") + "</td>" +
        '<td class="dim">' + (esc(r.fix) || "—") + "</td>" +
        '<td class="dim">' + (esc(r.owner) || "—") + "</td>" +
        "<td>" + (esc(r.status) || '<span class="dim">—</span>') + "</td>" +
        '<td class="dim">' + (esc(r.note) || "—") + "</td>" +
        '<td class="acts">' +
          '<button class="ico-btn" type="button" data-act="edit-inc" data-row="' + r.row +
            '" title="แก้ไขรายการ" aria-label="แก้ไขรายการ">' +
            '<svg aria-hidden="true" focusable="false" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L18.5 9.5l-4-4L4 16v4Z"/><path d="M13.5 6.5l4 4"/></svg>' +
          "</button>" +
          '<button class="ico-btn danger" type="button" data-act="del-inc" data-row="' + r.row +
            '" title="ลบรายการ" aria-label="ลบรายการ">' +
            '<svg aria-hidden="true" focusable="false" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9.5 7V5h5v2M6.5 7l1 13h9l1-13"/></svg>' +
          "</button>" +
        "</td>" +
      "</tr>";
    }).join("");
  }

  function setType(v) {
    document.getElementById("fType").value = v;
    syncTypeCards();
    renderIncidents();
  }

  function syncTypeCards() {
    var cur = document.getElementById("fType").value;
    Array.prototype.forEach.call(document.querySelectorAll(".tcard"), function (b) {
      b.setAttribute("aria-pressed", b.getAttribute("data-type") === cur ? "true" : "false");
    });
  }

  function wireFilters() {
    if (FILTERS_WIRED) return;
    FILTERS_WIRED = true;
    ["fType", "fSku", "fLoc"].forEach(function (id) {
      document.getElementById(id).addEventListener("change", function () { syncTypeCards(); renderIncidents(); });
    });
    document.getElementById("fQ").addEventListener("input", renderIncidents);
    document.getElementById("btnReset").addEventListener("click", function () {
      ["fType", "fSku", "fLoc"].forEach(function (id) { document.getElementById(id).value = ""; });
      document.getElementById("fQ").value = "";
      syncTypeCards();
      renderIncidents();
    });
  }

  /* =====================================================================
     เขียนกลับชีต — กำหนดเป้าหมาย + เพิ่ม/แก้ไข/ลบรายการในทะเบียนเหตุ
     ทุกฟังก์ชันฝั่งเซิร์ฟเวอร์คืน payload ล่าสุด → วาดหน้าใหม่ทันที
     ===================================================================== */
  var PENDING_DELETE = null;
  var TOAST_T = null;

  function hasServer() {
    return IS_GAS || !!API_URL;
  }

  /* =====================================================================
     เชื่อมต่อเซิร์ฟเวอร์ — หน้า Apps Script ใช้ google.script.run.api()
     หน้า GitHub Pages ใช้ fetch() ไปที่ API_URL (Web App /exec) ตอบ { ok, data, message, code }
     อ่าน (boot/getData) ไม่ต้องใช้ PIN · เขียนทุกคำสั่งต้องใช้ PIN (ตรวจฝั่งเซิร์ฟเวอร์)
     RUN() มีรูปแบบการเรียกเหมือน google.script.run เดิม
     ===================================================================== */
  var READ_ACTIONS = { boot: 1, getData: 1 };
  var API_ACTIONS = ["boot", "getData", "saveTarget", "saveMonthStock", "saveIncident", "deleteIncident",
    "saveAgingConfig", "saveAllocConfig", "savePickConfig", "saveStockCtrlMonth", "saveStockCtrlConfig"];
  var API_TIMEOUT_MS = 120000;
  var PIN_KEY = "kpiwh.pin";

  function apiErr(message, code) { var e = new Error(message); e.code = code || "ERROR"; return e; }

  function callApi(action, args, pin) {
    var req = { action: action, args: args, pin: pin };
    if (IS_GAS) {
      return new Promise(function (resolve, reject) {
        google.script.run
          .withSuccessHandler(function (txt) {
            try { resolve(JSON.parse(txt)); } catch (e) { reject(apiErr("ข้อมูลที่ได้รับจากเซิร์ฟเวอร์ไม่ถูกต้อง", "BAD_RESPONSE")); }
          })
          .withFailureHandler(function (err) {
            reject(apiErr("เชื่อมต่อเซิร์ฟเวอร์ไม่สำเร็จ: " + (err && err.message ? err.message : String(err)), "NETWORK"));
          })
          .api(req);
      });
    }
    if (!API_URL) return Promise.reject(apiErr("ยังไม่ได้ตั้งค่าที่อยู่เซิร์ฟเวอร์ (API_URL ใน config.js)", "NO_API_URL"));
    var ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctl) ctl.abort(); }, API_TIMEOUT_MS);
    var opt = READ_ACTIONS[action]
      ? { method: "GET", url: API_URL + (API_URL.indexOf("?") < 0 ? "?" : "&") + "action=" + encodeURIComponent(action) + "&_=" + Date.now() }
      : { method: "POST", url: API_URL, body: JSON.stringify(req) };
    return fetch(opt.url, {
      method: opt.method,
      body: opt.body,
      /* text/plain = "simple request" → เบราว์เซอร์ไม่ส่ง CORS preflight (Apps Script ไม่รองรับ OPTIONS) */
      headers: opt.body ? { "Content-Type": "text/plain;charset=utf-8" } : undefined,
      redirect: "follow",
      cache: "no-store",
      signal: ctl ? ctl.signal : undefined
    }).then(function (r) {
      if (!r.ok) throw apiErr("เซิร์ฟเวอร์ตอบกลับผิดพลาด (HTTP " + r.status + ") — กรุณาลองใหม่", "HTTP_" + r.status);
      return r.text();
    }).then(function (txt) {
      try { return JSON.parse(txt); }
      catch (e) { throw apiErr("เซิร์ฟเวอร์ไม่ได้ตอบเป็นข้อมูล — ตรวจว่า Deploy เว็บแอปแบบ Who has access = Anyone", "BAD_RESPONSE"); }
    }, function (err) {
      if (err && err.code) throw err;
      if (err && err.name === "AbortError") throw apiErr("หมดเวลารอเซิร์ฟเวอร์ (เกิน " + Math.round(API_TIMEOUT_MS / 1000) + " วินาที) — ตรวจสัญญาณอินเทอร์เน็ตแล้วลองใหม่", "TIMEOUT");
      throw apiErr("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — ตรวจสัญญาณอินเทอร์เน็ตแล้วลองใหม่ (ถ้าเน็ตปกติ ให้ผู้ดูแลตรวจว่า Deploy เว็บแอปแบบ Who has access = Anyone)", "NETWORK");
    }).then(function (env) {
      clearTimeout(timer);
      return env;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  function savedPin() { try { return sessionStorage.getItem(PIN_KEY) || ""; } catch (e) { return ""; } }
  function storePin(p) { try { if (p) sessionStorage.setItem(PIN_KEY, p); else sessionStorage.removeItem(PIN_KEY); } catch (e) { /* ignore */ } }

  /** กล่องใส่ PIN (ไม่ใช้ระบบ modal เดิม เพราะเปิดซ้อนบนฟอร์มที่กำลังบันทึก) */
  function askPin(msg) {
    return new Promise(function (resolve, reject) {
      var ov = document.createElement("div");
      ov.className = "pin-ov";
      ov.innerHTML =
        '<form class="pin-box" role="dialog" aria-modal="true" aria-labelledby="pinTitle" novalidate>' +
        '<h3 id="pinTitle">ใส่ PIN เพื่อบันทึกข้อมูล</h3>' +
        '<p class="dim">ทุกคนดูข้อมูลได้ แต่การเพิ่ม แก้ไข หรือลบ ต้องใช้ PIN ของทีม</p>' +
        '<input id="pinInput" type="password" inputmode="numeric" autocomplete="off" aria-label="PIN" maxlength="32">' +
        '<div class="pin-err" role="alert">' + esc(msg || "") + "</div>" +
        '<div class="pin-ft"><button type="button" class="btn-ghost" data-pin="cancel">ยกเลิก</button>' +
        '<button type="submit" class="btn">ยืนยัน</button></div></form>';
      document.body.appendChild(ov);
      var inp = ov.querySelector("#pinInput");
      setTimeout(function () { inp.focus(); }, 30);
      function done(ok) {
        document.removeEventListener("keydown", onKey, true);
        ov.parentNode && ov.parentNode.removeChild(ov);
        if (ok) resolve(inp.value.trim());
        else reject(apiErr("ยกเลิกแล้ว — ต้องใส่ PIN ก่อนบันทึก", "PIN_CANCEL"));
      }
      function onKey(e) { if (e.key === "Escape") { e.stopPropagation(); done(false); } }
      document.addEventListener("keydown", onKey, true);
      ov.querySelector('[data-pin="cancel"]').addEventListener("click", function () { done(false); });
      ov.querySelector("form").addEventListener("submit", function (e) {
        e.preventDefault();
        if (!inp.value.trim()) { ov.querySelector(".pin-err").textContent = "กรุณาใส่ PIN"; inp.focus(); return; }
        done(true);
      });
    });
  }

  function runAction(action, args) {
    if (READ_ACTIONS[action]) {
      var once = function () { return callApi(action); };
      /* อ่านข้อมูล: เน็ตหลุด/หมดเวลา ลองซ้ำให้อัตโนมัติ 1 ครั้ง */
      return once().catch(function (err) {
        if (err.code !== "NETWORK" && err.code !== "TIMEOUT" && String(err.code).indexOf("HTTP_5") !== 0) throw err;
        return new Promise(function (r) { setTimeout(r, 1500); }).then(once);
      }).then(unwrap);
    }
    var pinP = savedPin() ? Promise.resolve(savedPin()) : askPin();
    return pinP.then(function (pin) {
      return callApi(action, args, pin).then(function (env) {
        if (env && env.ok) storePin(pin);
        else if (env && (env.code === "PIN_INVALID" || env.code === "PIN_LOCKED")) storePin("");
        if (env && env.code === "PIN_INVALID") env.message = "PIN ไม่ถูกต้อง — กดบันทึกอีกครั้งเพื่อใส่ PIN ใหม่";
        return unwrap(env);
      });
    });
  }

  function unwrap(env) {
    if (!env || typeof env !== "object") throw apiErr("ข้อมูลที่ได้รับจากเซิร์ฟเวอร์ไม่ถูกต้อง", "BAD_RESPONSE");
    if (!env.ok) throw apiErr(env.message || "เกิดข้อผิดพลาดที่เซิร์ฟเวอร์", env.code);
    return env.data;
  }

  /** ใช้แทน google.script.run — RUN().withSuccessHandler(f).withFailureHandler(g).saveIncident(x) */
  function RUN() {
    var okFn = function () {}, failFn = function () {};
    var o = {
      withSuccessHandler: function (f) { okFn = f; return o; },
      withFailureHandler: function (f) { failFn = f; return o; }
    };
    API_ACTIONS.forEach(function (a) {
      o[a] = function (arg) {
        runAction(a, arg).then(function (data) { okFn(data); }, function (err) { failFn(err); });
      };
    });
    return o;
  }

  function toast(msg) {
    var el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.classList.add("on");
    if (TOAST_T) clearTimeout(TOAST_T);
    TOAST_T = setTimeout(function () { el.classList.remove("on"); }, 2800);
  }

  function showFormErr(id, msg) {
    var el = document.getElementById(id);
    if (!el) return;
    if (!msg) { el.hidden = true; el.textContent = ""; return; }
    el.hidden = false;
    el.textContent = msg;
  }

  function openModal(id) {
    var el = document.getElementById(id);
    if (!el) return;
    el.hidden = false;
    document.body.classList.add("modal-open");
    var first = el.querySelector("input:not([type=hidden])");
    if (first) setTimeout(function () { first.focus(); }, 40);
  }

  function closeModals() {
    ["mTarget", "mInc", "mConfirm", "mAgingCfg", "mStockCtrl", "mStock", "mPickCfg", "mAllocCfg"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    document.body.classList.remove("modal-open");
    PENDING_DELETE = null;
  }

  function busy(btn, on, label) {
    if (!btn) return;
    if (on) {
      btn.dataset.label = btn.textContent;
      btn.disabled = true;
      btn.textContent = label || "กำลังบันทึก…";
    } else {
      btn.disabled = false;
      if (btn.dataset.label) btn.textContent = btn.dataset.label;
    }
  }

  /* ---------- เป้าหมาย KPI ---------- */
  function openTargetModal() {
    showFormErr("tErr", "");
    var inp = document.getElementById("tPct");
    var t = targetPct();
    inp.value = t === null ? "" : String(t);
    openModal("mTarget");
    setTimeout(function () { inp.focus(); inp.select(); }, 50);
  }

  function submitTarget() {
    var btn = document.getElementById("tSave");
    var raw = document.getElementById("tPct").value.trim();
    var n = raw === "" ? NaN : Number(raw);
    if (!isFinite(n)) return showFormErr("tErr", "กรุณากรอกตัวเลขเปอร์เซ็นต์ เช่น 0.5");
    if (n < 0) return showFormErr("tErr", "เป้าหมายต้องไม่ติดลบ (0 = ไม่ยอมให้เสียหายแม้ 1 ชิ้น)");
    if (n > 100) return showFormErr("tErr", "เป้าหมายต้องไม่เกิน 100%");
    if (!hasServer()) return showFormErr("tErr", "การบันทึกใช้ไม่ได้ — ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ (ตรวจ API_URL ใน config.js)");

    showFormErr("tErr", "");
    busy(btn, true, "กำลังบันทึก…");
    RUN()
      .withSuccessHandler(function (data) {
        busy(btn, false);
        closeModals();
        if (data && data.meta) { D = data; renderAll(); }
        toast("บันทึกเป้าหมาย " + pct(n, 3) + " แล้ว");
      })
      .withFailureHandler(function (err) {
        busy(btn, false);
        showFormErr("tErr", (err && err.message) ? err.message : String(err));
      })
      .saveTarget(n);
  }

  /* ---------- รายการในทะเบียนเหตุ ---------- */
  function setVal(id, v) {
    var el = document.getElementById(id);
    if (el) el.value = (v === null || v === undefined) ? "" : v;
  }
  function getVal(id) {
    var el = document.getElementById(id);
    return el ? el.value.trim() : "";
  }

  /** เติมตัวเลือกใน datalist จากค่าที่มีอยู่แล้วในทะเบียน */
  function fillList(id, values) {
    var dl = document.getElementById(id);
    if (!dl) return;
    var seen = {};
    var html = "";
    values.forEach(function (v) {
      var t = String(v === null || v === undefined ? "" : v).trim();
      if (!t || seen[t]) return;
      seen[t] = 1;
      html += '<option value="' + esc(t) + '"></option>';
    });
    dl.innerHTML = html;
  }

  function openIncidentModal(row) {
    showFormErr("iErr", "");
    var rec = null;
    var target = (row === null || row === undefined) ? null : row;
    if (target !== null) {
      (D.incidents || []).some(function (r) {
        if (r.row === target) { rec = r; return true; }
        return false;
      });
      if (!rec) { toast("ไม่พบรายการนี้ — กด “รีเฟรชข้อมูล” แล้วลองใหม่"); return; }
    }

    document.getElementById("mIncTtl").textContent = rec ? "แก้ไขรายการ" : "เพิ่มรายการ";
    setVal("iRow", rec ? rec.row : "");

    /* ช่วยกรอกด้วยค่าที่มีอยู่จริง — ลดการเกิดหมวดใหม่จากคำที่พิมพ์ต่าง */
    fillList("dlCause", (D.incidents || []).map(function (r) { return r.cause; }));
    fillList("dlLoc", (D.incidents || []).map(function (r) {
      return r.location === "ไม่ระบุ" ? "" : r.location;
    }));

    if (rec) {
      setVal("iDate", rec.date && rec.date.iso ? rec.date.iso : "");
      setVal("iQty", rec.qty);
      setVal("iContainer", rec.container);
      setVal("iSku", rec.sku);
      setVal("iProduct", rec.product);
      setVal("iLocation", rec.location === "ไม่ระบุ" ? "" : rec.location);
      setVal("iDamageType", rec.damageType);
      setVal("iCause", rec.cause);
      setVal("iFix", rec.fix);
      setVal("iOwner", rec.owner);
      setVal("iStatus", rec.status);
      setVal("iNote", rec.note);
    } else {
      ["iDate", "iQty", "iContainer", "iSku", "iProduct", "iLocation", "iDamageType",
       "iCause", "iFix", "iOwner", "iStatus", "iNote"].forEach(function (id) { setVal(id, ""); });
      setVal("iDate", (D.meta && D.meta.todayIso) || "");
    }

    openModal("mInc");
    setTimeout(function () {
      var el = document.getElementById(rec ? "iQty" : "iContainer");
      if (el) el.focus();
    }, 50);
  }

  function submitIncident(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    var btn = document.getElementById("iSave");
    var rowVal = getVal("iRow");
    var payload = {
      row: rowVal === "" ? null : parseInt(rowVal, 10),
      date: getVal("iDate"),
      qty: getVal("iQty"),
      container: getVal("iContainer"),
      sku: getVal("iSku"),
      product: getVal("iProduct"),
      location: getVal("iLocation"),
      damageType: getVal("iDamageType"),
      cause: getVal("iCause"),
      fix: getVal("iFix"),
      owner: getVal("iOwner"),
      status: getVal("iStatus"),
      note: getVal("iNote")
    };

    if (!payload.date) return showFormErr("iErr", "กรุณาระบุวันที่พบ");
    var q = Number(payload.qty);
    if (payload.qty === "" || !isFinite(q) || q <= 0) {
      return showFormErr("iErr", "จำนวนเสียหายต้องเป็นตัวเลขมากกว่า 0 ชิ้น");
    }
    if (Math.round(q) !== q) return showFormErr("iErr", "จำนวนเสียหายต้องเป็นจำนวนเต็ม (ชิ้น)");
    if (!payload.container && !payload.sku && !payload.product) {
      return showFormErr("iErr", "กรุณากรอกอย่างน้อยหนึ่งช่อง: เลขตัวถัง / SKU / รายละเอียดสินค้า");
    }
    if (!hasServer()) return showFormErr("iErr", "การบันทึกใช้ไม่ได้ — ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ (ตรวจ API_URL ใน config.js)");

    showFormErr("iErr", "");
    busy(btn, true, "กำลังบันทึก…");
    RUN()
      .withSuccessHandler(function (data) {
        busy(btn, false);
        closeModals();
        if (data && data.meta) { D = data; renderAll(); }
        toast(payload.row === null ? "เพิ่มรายการแล้ว" : "บันทึกการแก้ไขแล้ว");
      })
      .withFailureHandler(function (err) {
        busy(btn, false);
        showFormErr("iErr", (err && err.message) ? err.message : String(err));
      })
      .saveIncident(payload);
  }

  /* ---------- ลบรายการ ---------- */
  function askDelete(row) {
    var rec = null;
    (D.incidents || []).some(function (r) {
      if (r.row === row) { rec = r; return true; }
      return false;
    });
    if (!rec) { toast("ไม่พบรายการนี้ — กด “รีเฟรชข้อมูล” แล้วลองใหม่"); return; }

    PENDING_DELETE = { kind: "inc", row: row };
    showFormErr("cErr", "");
    var who = document.getElementById("cWho");
    if (who) who.textContent = 'การลบจะลบแถวออกจากชีต "KPI เสียหาย WH" จริง และกู้คืนไม่ได้';
    var parts = [];
    if (rec.date && rec.date.ok) parts.push("วันที่ " + dateText(rec.date));
    if (rec.sku) parts.push("SKU " + rec.sku);
    if (rec.product) parts.push(rec.product);
    parts.push("จำนวน " + nf(rec.qty) + " ชิ้น");
    document.getElementById("mConfirmBody").textContent =
      "ต้องการลบรายการ “" + parts.join(" · ") + "” ออกจากทะเบียนเหตุหรือไม่?";
    openModal("mConfirm");
  }

  function doDelete() {
    if (!PENDING_DELETE) return;
    var btn = document.getElementById("cYes");
    var pd = PENDING_DELETE;
    var row = pd.row;
    if (!hasServer()) return showFormErr("cErr", "การลบใช้ไม่ได้ — ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ (ตรวจ API_URL ใน config.js)");

    showFormErr("cErr", "");
    busy(btn, true, "กำลังลบ…");
    var req = RUN()
      .withSuccessHandler(function (data) {
        busy(btn, false);
        closeModals();
        if (data && data.meta) { D = data; renderAll(); }
        toast("ลบรายการแล้ว");
      })
      .withFailureHandler(function (err) {
        busy(btn, false);
        showFormErr("cErr", (err && err.message) ? err.message : String(err));
      });
    req.deleteIncident(row);
  }

  /* ---------- ข้อ 4: ตั้งเป้าหมาย KPI (ข้อมูลรายการแก้ที่ระบบบันทึกรายการรถรอซ่อม) ---------- */
  function openAgingConfigModal() {
    showFormErr("agCfgErr", "");
    var a = AGING();
    if (!a || !a.ok) { toast("ยังเปิดไฟล์บันทึกรายการรถรอซ่อมไม่ได้"); return; }
    setVal("agTarget", agingTarget() === null ? "" : agingTarget());
    openModal("mAgingCfg");
    setTimeout(function () {
      var el = document.getElementById("agTarget");
      if (el) { el.focus(); el.select(); }
    }, 50);
  }

  function submitAgingConfig() {
    var btn = document.getElementById("agCfgSave");
    var tRaw = getVal("agTarget");
    var t = tRaw === "" ? NaN : Number(tRaw);

    if (!isFinite(t)) return showFormErr("agCfgErr", "กรุณากรอกเป้าหมาย KPI เป็นตัวเลข");
    if (t < 0 || t > 100) return showFormErr("agCfgErr", "เป้าหมาย KPI ต้องอยู่ระหว่าง 0–100%");
    if (!hasServer()) {
      return showFormErr("agCfgErr", "การบันทึกใช้ไม่ได้ — ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ (ตรวจ API_URL ใน config.js)");
    }

    showFormErr("agCfgErr", "");
    busy(btn, true, "กำลังบันทึก…");
    RUN()
      .withSuccessHandler(function (data) {
        busy(btn, false);
        closeModals();
        if (data && data.meta) { D = data; renderAll(); }
        toast("บันทึกเป้าหมาย " + pct(t, 1) + " แล้ว");
      })
      .withFailureHandler(function (err) {
        busy(btn, false);
        showFormErr("agCfgErr", (err && err.message) ? err.message : String(err));
      })
      .saveAgingConfig(t);
  }

  /* ---------- Dashboard: อัปเดตสต็อกสิ้นเดือน ---------- */
  function openStockModal(row) {
    showFormErr("skErr", "");
    var rec = null;
    (D.months || []).some(function (m) {
      if (m.row === row) { rec = m; return true; }
      return false;
    });
    if (!rec) { toast("ไม่พบเดือนนี้ — กด “รีเฟรชข้อมูล” แล้วลองใหม่"); return; }
    setVal("skRow", String(rec.row));
    setVal("skMonth", rec.label || "");
    setVal("skQty", rec.stock === null || rec.stock === undefined ? "" : rec.stock);
    var t = document.getElementById("skMonthTxt");
    if (t) t.textContent = rec.label || "—";
    openModal("mStock");
    setTimeout(function () {
      var el = document.getElementById("skQty");
      if (el) { el.focus(); el.select(); }
    }, 50);
  }

  function submitStock(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    var btn = document.getElementById("skSave");
    var row = parseInt(getVal("skRow"), 10);
    var raw = getVal("skQty").trim().replace(/,/g, "");
    var qty = raw === "" ? null : Number(raw);

    if (!row || !isFinite(row)) return showFormErr("skErr", "ไม่พบแถวของเดือนนี้");
    if (qty !== null) {
      if (!isFinite(qty)) return showFormErr("skErr", "กรุณากรอกสต็อกเป็นตัวเลข");
      if (qty < 0) return showFormErr("skErr", "สต็อกสิ้นเดือนต้องไม่ติดลบ");
      if (Math.round(qty) !== qty) return showFormErr("skErr", "สต็อกสิ้นเดือนต้องเป็นจำนวนเต็ม (ชิ้น)");
    }
    if (!hasServer()) {
      return showFormErr("skErr", "การบันทึกใช้ไม่ได้ — ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ (ตรวจ API_URL ใน config.js)");
    }

    showFormErr("skErr", "");
    busy(btn, true, "กำลังบันทึก…");
    RUN()
      .withSuccessHandler(function (data) {
        busy(btn, false);
        closeModals();
        if (data && data.meta) { D = data; renderAll(); }
        toast(qty === null
          ? "ล้างสต็อกสิ้นเดือนของ " + getVal("skMonth") + " แล้ว"
          : "อัปเดตสต็อกสิ้นเดือนของ " + getVal("skMonth") + " เป็น " + nf(qty) + " ชิ้นแล้ว");
      })
      .withFailureHandler(function (err) {
        busy(btn, false);
        showFormErr("skErr", (err && err.message) ? err.message : String(err));
      })
      .saveMonthStock({ row: row, stock: qty === null ? "" : qty });
  }

  /* ---------- ข้อ 5: อัปเดตจำนวนรายเดือน ---------- */
  function openStockCtrlModal(row, month) {
    showFormErr("scErr", "");
    var s = STOCKCTRL();
    if (!s || !s.ok) { toast("ยังไม่มีข้อมูลแท็บ KPI Stock Control"); return; }
    var rec = null;
    (s.months || []).some(function (m) {
      if (m.row === row) { rec = m; return true; }
      return false;
    });
    if (!rec) { toast("ไม่พบเดือนนี้ — กด “รีเฟรชข้อมูล” แล้วลองใหม่"); return; }
    setVal("scRow", String(rec.row));
    setVal("scMonth", rec.month);
    setVal("scIssued", rec.issued === null || rec.issued === undefined ? "" : rec.issued);
    setVal("scShort", rec.short === null || rec.short === undefined ? "" : rec.short);
    var t = document.getElementById("scMonthTxt");
    if (t) t.textContent = month || rec.label || rec.month;
    openModal("mStockCtrl");
    setTimeout(function () {
      var el = document.getElementById("scIssued");
      if (el) { el.focus(); el.select(); }
    }, 50);
  }

  function submitStockCtrlMonth(ev) {
    if (ev && ev.preventDefault) ev.preventDefault();
    var btn = document.getElementById("scSave");
    var rowVal = getVal("scRow");
    var row = rowVal === "" ? null : parseInt(rowVal, 10);
    var issuedRaw = getVal("scIssued").trim();
    var shortRaw = getVal("scShort").trim();
    var issued = issuedRaw === "" ? NaN : Number(issuedRaw);
    var shortv = shortRaw === "" ? NaN : Number(shortRaw);

    if (!row || !isFinite(row)) return showFormErr("scErr", "ไม่พบแถวของเดือนนี้");
    if (!isFinite(issued)) return showFormErr("scErr", "กรุณากรอกจำนวนรายการเบิกทั้งหมดเป็นตัวเลข");
    if (issued < 0) return showFormErr("scErr", "จำนวนรายการเบิกทั้งหมดต้องไม่ติดลบ");
    if (Math.round(issued) !== issued) return showFormErr("scErr", "จำนวนรายการเบิกทั้งหมดต้องเป็นจำนวนเต็ม");
    if (!isFinite(shortv)) return showFormErr("scErr", "กรุณากรอกจำนวนรายการที่ไม่มีสินค้าส่งเป็นตัวเลข");
    if (shortv < 0) return showFormErr("scErr", "จำนวนรายการที่ไม่มีสินค้าส่งต้องไม่ติดลบ");
    if (Math.round(shortv) !== shortv) return showFormErr("scErr", "จำนวนรายการที่ไม่มีสินค้าส่งต้องเป็นจำนวนเต็ม");
    if (shortv > issued) return showFormErr("scErr", "จำนวนที่ไม่มีสินค้าส่งต้องไม่เกินจำนวนเบิกทั้งหมด");
    if (!hasServer()) {
      return showFormErr("scErr", "การบันทึกใช้ไม่ได้ — ยังไม่ได้เชื่อมต่อเซิร์ฟเวอร์ (ตรวจ API_URL ใน config.js)");
    }

    showFormErr("scErr", "");
    busy(btn, true, "กำลังบันทึก…");
    RUN()
      .withSuccessHandler(function (data) {
        busy(btn, false);
        closeModals();
        if (data && data.meta) { D = data; renderAll(); }
        toast("อัปเดตจำนวนของ " + getVal("scMonth") + " แล้ว");
      })
      .withFailureHandler(function (err) {
        busy(btn, false);
        showFormErr("scErr", (err && err.message) ? err.message : String(err));
      })
      .saveStockCtrlMonth({ row: row, issued: issued, short: shortv });
  }

  /* ---------- ผูกเหตุการณ์ครั้งเดียว (ปุ่มถูกสร้างใหม่ทุกครั้งที่วาดหน้า) ---------- */
  function wireActions() {
    document.addEventListener("click", function (e) {
      var el = e.target.closest ? e.target.closest("[data-act]") : null;
      if (!el) return;
      var act = el.getAttribute("data-act");
      if (act === "edit-target") { e.preventDefault(); openTargetModal(); }
      else if (act === "go-view") { e.preventDefault(); showView(el.getAttribute("data-view")); }
      else if (act === "add-inc") { e.preventDefault(); openIncidentModal(null); }
      else if (act === "edit-inc") {
        e.preventDefault();
        openIncidentModal(parseInt(el.getAttribute("data-row"), 10));
      } else if (act === "del-inc") {
        e.preventDefault();
        askDelete(parseInt(el.getAttribute("data-row"), 10));
      } else if (act === "aging-cfg") {
        e.preventDefault();
        openAgingConfigModal();
      } else if (act === "edit-stock") {
        e.preventDefault();
        openStockModal(parseInt(el.getAttribute("data-row"), 10));
      } else if (act === "edit-stockctrl") {
        e.preventDefault();
        openStockCtrlModal(parseInt(el.getAttribute("data-row"), 10),
          el.getAttribute("data-month") || "");
      } else if (act === "alloc-cfg") {
        e.preventDefault();
        openAllocConfigModal();
      } else if (act === "close-modal") {
        e.preventDefault();
        closeModals();
      }
    });

    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      var open = ["mTarget", "mInc", "mConfirm", "mAgingCfg", "mStockCtrl", "mStock", "mPickCfg", "mAllocCfg"].some(function (id) {
        var el = document.getElementById(id);
        return el && !el.hidden;
      });
      if (open) { e.preventDefault(); closeModals(); }
    });

    Array.prototype.forEach.call(document.querySelectorAll("[data-pct]"), function (b) {
      b.addEventListener("click", function () {
        setVal("tPct", b.getAttribute("data-pct"));
        showFormErr("tErr", "");
      });
    });

    document.getElementById("tSave").addEventListener("click", submitTarget);
    document.getElementById("iSave").addEventListener("click", function () { submitIncident(); });
    document.getElementById("incForm").addEventListener("submit", submitIncident);
    document.getElementById("agCfgSave").addEventListener("click", submitAgingConfig);
    document.getElementById("pkCfgSave").addEventListener("click", submitPickConfig);
    document.getElementById("alCfgSave").addEventListener("click", submitAllocConfig);
    var scForm = document.getElementById("stockCtrlForm");
    if (scForm) scForm.addEventListener("submit", submitStockCtrlMonth);
    var scSave = document.getElementById("scSave");
    if (scSave) scSave.addEventListener("click", function () { submitStockCtrlMonth(); });
    var skForm = document.getElementById("stockForm");
    if (skForm) skForm.addEventListener("submit", submitStock);
    var skSave = document.getElementById("skSave");
    if (skSave) skSave.addEventListener("click", function () { submitStock(); });
    document.getElementById("cYes").addEventListener("click", doDelete);
  }

  /* ---------- notes ---------- */
  function renderNotes() {
    var m = D.meta || {};
    var y = D.year || {};
    var el = document.getElementById("notes");
    el.innerHTML =
      "<p><b>KPI รายเดือน</b> = เสียหายรวมในเดือน ÷ สต็อกสิ้นเดือน × 100</p>" +
      "<p><b>KPI ทั้งปี</b> = เสียหายสะสม <b>" + nf(y.totalDamage || 0) +
      "</b> ชิ้น ÷ สต็อกสิ้นเดือนเฉลี่ย <b>" +
      (y.avgStockPositive === null ? "—" : nf(Math.round(y.avgStockPositive))) + "</b> ชิ้น × 100" +
      "<br><span class='dim'>" + esc(y.avgStockBasis || "") + "</span></p>" +
      "<p class='warn-note'><b>ตัวหาร</b> — เฉลี่ยนับเฉพาะเดือนที่สต็อก &gt; 0 แต่เสียหายนับทุกเดือน " +
      "ถ้าสต็อกติดลบหลายเดือน KPI ทั้งปีจะสูงเกินจริง</p>" +
      "<p><b>กฎสถานะ</b> — ผ่านเมื่อ |KPI| ≤ เป้า · ไม่ผ่านเมื่อ |KPI| &gt; เป้า · " +
      "รอกรอกสต็อกเมื่อไม่มีเดือนใดที่สต็อก &gt; 0</p>" +
      (y.totalDamage !== (y.totalDamageCalc || 0)
        ? "<p class='warn-note'><b>ผลรวมไม่ตรงกัน</b> — ชีทสรุป <b>" + nf(y.totalDamage) +
          "</b> ชิ้น แต่คำนวณจากชีทเหตุได้ <b>" + nf(y.totalDamageCalc || 0) +
          "</b> ชิ้น — “วันที่พบ” ต้องเป็นวันที่จริง ไม่ใช่ข้อความ</p>"
        : "") +
      (targetPct() === null
        ? "<p class='warn-note'><b>ยังไม่ได้ตั้งเป้าหมาย KPI</b> — เซลล์ <b>" + esc(m.targetCell || "B4") +
          "</b> ยังไม่ใช่ตัวเลข (หรือเป็นข้อความที่อ่านเป็นตัวเลขไม่ได้) " +
          "แอปจึงยังประเมินสถานะไม่ได้ และจะขึ้นสถานะ “รอตั้งเป้าหมาย” แทน “ไม่ผ่าน”<br>" +
          "วิธีแก้ — กดปุ่ม <b>แก้ไข</b> ที่การ์ดเป้าหมาย หรือกรอกตัวเลขเปอร์เซ็นต์ในเซลล์นั้น " +
          "(เช่น 0.5 = 0.500%)</p>"
        : "<p><b>เป้าหมายปัจจุบัน</b> — " + esc(targetText()) + " (อ่านจาก " + esc(m.targetCell || "") + ")" +
          (targetPct() === 0
            ? " · <b>0%</b> หมายถึงไม่ยอมให้เสียหายแม้ 1 ชิ้น — เดือนที่มีความเสียหายจะเป็นการประเมิน “ไม่ผ่าน”"
            : "") + "</p>");
  }

  /* ---------- chart ---------- */
  var targetLinePlugin = {
    id: "targetLine",
    afterDatasetsDraw: function (c) {
      var t = targetPct();
      if (t === null) return;
      var y = c.scales.y;
      if (!y) return;
      var py = y.getPixelForValue(t);
      var ctx = c.ctx, a = c.chartArea;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = "#15803d";
      ctx.beginPath(); ctx.moveTo(a.left, py); ctx.lineTo(a.right, py); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#15803d";
      ctx.font = "600 12px 'Noto Sans Thai',sans-serif";
      ctx.textAlign = "right"; ctx.textBaseline = "bottom";
      ctx.fillText("เป้าหมาย " + pct(t, 3), a.right - 4, py - 3);
      ctx.restore();
    }
  };

  /* กราฟแนวโน้มข้อ 1 = กราฟเดียว แกนเดียว (แก้ 13/11/2569 หลังผู้ใช้อ่านแบบหลายแกน/หลายกราฟไม่เข้าใจ)
     แท่ง KPI % สีตามสถานะ + ตัวเลขบนหัวแท่ง + เส้นประเป้าหมาย
     ใต้ชื่อเดือน = "เสียหาย N" / "สต็อก N" (ตัวเลข ไม่ใช่กราฟ) — จอแคบเหลือชื่อเดือนอย่างเดียว ดูตัวเลขใน tooltip */
  var barValuePlugin = {
    id: "barValue",
    afterDatasetsDraw: function (c) {
      var meta = c.getDatasetMeta(0), ds = c.data.datasets[0], ctx = c.ctx;
      ctx.save();
      ctx.font = "600 11.5px 'Noto Sans Thai',sans-serif";
      ctx.textAlign = "center"; ctx.textBaseline = "bottom";
      meta.data.forEach(function (bar, i) {
        var v = ds.data[i];
        if (v === null || v === undefined) return;
        ctx.fillStyle = (ds.labelColors && ds.labelColors[i]) || "#3d4d44";
        ctx.fillText(pct(v, 3), bar.x, Math.min(bar.y, bar.base) - 4);
      });
      ctx.restore();
    }
  };

  function renderChart() {
    var el = document.getElementById("kpiChart");
    if (!el || typeof Chart === "undefined") return;
    var ms = D.months || [];
    var wide = (el.parentNode && el.parentNode.clientWidth || 0) >= 560;
    var labels = ms.map(function (m) {
      if (!wide) return m.shortLabel;
      return [m.shortLabel,
        "เสียหาย " + (m.damage === null || m.damage === undefined ? "—" : nf(m.damage)),
        "สต็อก " + (m.stock === null || m.stock === undefined ? "ยังไม่กรอก" : nf(m.stock))];
    });
    var kpiVals = ms.map(function (m) { return m.kpi === null ? null : Math.round(m.kpi * 10000) / 10000; });
    var colors = ms.map(function (m) {
      if (m.stock === null) return "rgba(101,107,115,.28)";
      if (m.stock < 0) return "#b45309";
      return m.isPass ? "#15803d" : "#c81e1e";
    });
    /* ตัวเลขบนหัวแท่ง: ไม่ผ่าน = แดงเข้ม (--fail-ink) ที่เหลือ = --ink-2 */
    var labelColors = ms.map(function (m) { return m.stock !== null && !m.isPass ? "#991b1b" : "#3d4d44"; });

    // ช่วงแกน Y ของ KPI
    var finite = kpiVals.filter(function (v) { return v !== null; });
    var t = targetPct();
    var lo = 0, hi = 0;
    finite.forEach(function (v) { lo = Math.min(lo, v); hi = Math.max(hi, v); });
    if (t !== null) { lo = Math.min(lo, t); hi = Math.max(hi, t); }
    /* แกนเริ่มที่ 0 เสมอ — ติดลบเฉพาะเมื่อมีค่าติดลบจริง · เผื่อหัวแท่งไว้วางตัวเลข */
    var pad = Math.max((hi - lo) * 0.22, 0.02);
    var yMin = lo < 0 ? lo - pad : 0, yMax = hi + pad;

    mountChart("kpiChart", {
      type: "bar",
      data: {
        labels: labels,
        datasets: [{
          label: "KPI (%)", data: kpiVals, labelColors: labelColors,
          backgroundColor: colors, borderColor: colors, borderWidth: 1,
          borderRadius: 4, maxBarThickness: 52
        }]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        layout: { padding: { top: 18, right: 4 } },
        scales: {
          y: {
            min: yMin, suggestedMax: yMax,
            title: { display: true, text: "KPI (%)", font: { size: 11, weight: "600" } },
            grid: { color: "#e9efeb" }, border: { display: false },
            ticks: { font: { size: 11 }, color: "#656b73",
              callback: function (v) { return Math.round(v * 1000) / 1000 + "%"; } }
          },
          x: {
            grid: { display: false }, border: { color: "#e1e8e3" },
            ticks: {
              autoSkip: false, maxRotation: 0, font: { size: 11.5 }, color: "#3d4d44"
            }
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: "rgba(21,23,27,.94)", padding: 10, cornerRadius: 8,
            titleFont: { size: 12.5, weight: "600" }, bodyFont: { size: 12 },
            callbacks: {
              title: function (items) { return ms[items[0].dataIndex].label; },
              label: function (c) { return " KPI: " + pct(c.parsed.y, 4); },
              afterBody: function (items) {
                var m = ms[items[0].dataIndex];
                var l = [
                  "เสียหาย: " + nf(m.damage) + " ชิ้น",
                  "สต็อกสิ้นเดือน: " + (m.stock === null ? "ยังไม่กรอก" : nf(m.stock) + " ชิ้น"),
                  "สถานะ: " + m.status
                ];
                if (m.statusReason) l.push(m.statusReason);
                if (m.statusSheet && m.statusSheet !== m.status) l.push("สถานะในชีต: " + m.statusSheet);
                return l;
              }
            }
          }
        }
      },
      plugins: [targetLinePlugin, barValuePlugin]
    });
  }

  /* ---------- กราฟข้อ 2 ---------- */
  var GRID = { color: "#e9efeb" };
  var AXIS = { grid: { display: false }, border: { color: "#e1e8e3" }, ticks: { font: { size: 11.5 } } };
  var LEGEND = {
    position: "top", align: "end",
    labels: { boxWidth: 11, font: { size: 11.5 }, usePointStyle: true, padding: 14 }
  };
  var TIP = {
    backgroundColor: "rgba(21,23,27,.94)", padding: 10, cornerRadius: 8,
    titleFont: { size: 12.5, weight: "600" }, bodyFont: { size: 12 }
  };

  function renderAllocCharts() {
    var a = A();
    if (!a.ok || !a.months.length || typeof Chart === "undefined") return;

    /* ---- แท่งซ้อนสี: เดือน × ช่องทาง (FG) ---- */
    var labels = a.months.map(function (m) { return m.short; });
    var sets = a.channels.map(function (c, i) {
      return {
        label: c, stack: "s",
        data: a.months.map(function (m) { return m.FG.cells[c] || 0; }),
        backgroundColor: CH_COLORS[i % CH_COLORS.length], borderWidth: 0
      };
    });
    mountChart("allocChannelChart", {
      type: "bar",
      data: { labels: labels, datasets: sets },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        scales: {
          x: AXIS,
          y: { beginAtZero: true, stacked: true, grid: GRID, border: { display: false },
               ticks: { font: { size: 11 }, color: "#656b73", precision: 0 } },
          y1: { display: false }
        },
        plugins: {
          legend: LEGEND,
          tooltip: Object.assign({}, TIP, {
            callbacks: {
              label: function (c) { return " " + c.dataset.label + ": " + nf(c.parsed.y) + " รายการ"; },
              afterBody: function (items) {
                var i = items[0].dataIndex, m = a.months[i];
                if (m.partial) return ["⚠ " + m.partialNote + " — เดือนนี้ยังไม่จบ ยอดจะยังเพิ่มได้"];
              }
            }
          })
        }
      }
    });

    /* ---- แท่งนอน: อันดับสาเหตุ FG ---- */
    var topN = 8;
    var union = [];
    a.causeRank.FG.forEach(function (r) {
      if (union.indexOf(r.cause) < 0) union.push(r.cause);
    });
    var byName = {};
    a.causeRank.FG.forEach(function (r) { byName[r.cause] = r; });
    union = union.map(function (c) { return byName[c]; })
      .sort(function (x, y) { return (y.count) - (x.count); })
      .slice(0, topN)
      .reverse();

    mountChart("allocCauseChart", {
      type: "bar",
      data: {
        labels: union.map(function (r) { return r.cause; }),
        datasets: [
          { label: "FG", data: union.map(function (r) { return r.count; }),
            backgroundColor: "#15803d", borderRadius: 4, maxBarThickness: 15 }
        ]
      },
      options: {
        indexAxis: "y",
        responsive: true, maintainAspectRatio: false,
        scales: {
          x: { beginAtZero: true, grid: GRID, border: { display: false },
               ticks: { font: { size: 11 }, color: "#656b73", precision: 0 } },
          y: { grid: { display: false }, border: { display: false },
               ticks: { font: { size: 11.5 } } }
        },
        plugins: {
          legend: LEGEND,
          tooltip: Object.assign({}, TIP, {
            callbacks: {
              label: function (c) { return " " + c.dataset.label + ": " + nf(c.parsed.x) + " รายการ"; }
            }
          })
        }
      }
    });
  }

  /* ---------- กราฟข้อ 4: แนวโน้มรายเดือน (แท่งผ่าน/ไม่ผ่าน + เส้นอัตราผ่าน) + โดนัทผล KPI ---------- */
  function renderAgingChart() {
    var a = AGING();
    if (!a || !a.ok || typeof Chart === "undefined") return;
    var s = repairStats(repairFilteredRows());

    if (document.getElementById("rkDonut")) {
      var empty = !(s.pass + s.fail + s.wait);
      mountChart("rkDonut", {
        type: "doughnut",
        data: {
          labels: ["ผ่าน", "ไม่ผ่าน", "รอ (ยังไม่ครบกำหนด)"],
          datasets: [{
            data: empty ? [1] : [s.pass, s.fail, s.wait],
            backgroundColor: empty ? ["#e1e8e3"] : ["#10b981", "#ef4444", "#f59e0b"],
            borderColor: "#fff", borderWidth: 2, hoverOffset: 4
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: "74%",
          plugins: {
            legend: { display: false },
            tooltip: empty ? { enabled: false } : Object.assign({}, TIP, {
              callbacks: { label: function (c) { return " " + c.label + ": " + nf(c.parsed) + " คัน"; } }
            })
          }
        }
      });
    }

    var el = document.getElementById("agingKpiChart");
    if (!el || !s.months.length) return;
    var ms = s.months;
    var ctx = el.getContext("2d");
    var grad = ctx.createLinearGradient(0, 0, 0, el.clientHeight || 300);
    grad.addColorStop(0, "rgba(21,128,61,.22)");
    grad.addColorStop(1, "rgba(21,128,61,0)");

    mountChart("agingKpiChart", {
      type: "bar",
      data: {
        labels: ms.map(function (m) { return m.label; }),
        datasets: [
          {
            type: "line", label: "อัตราผ่าน", data: ms.map(function (m) { return m.rate === null ? null : Math.round(m.rate * 10) / 10; }),
            yAxisID: "y1", borderColor: "#15803d", backgroundColor: grad, fill: "origin",
            borderWidth: 2, pointRadius: 4, pointHoverRadius: 6,
            pointBackgroundColor: "#fff", pointBorderColor: "#15803d", pointBorderWidth: 2,
            tension: .25, spanGaps: true, order: 0
          },
          {
            label: "ผ่าน", data: ms.map(function (m) { return m.pass; }), yAxisID: "y",
            stack: "n", backgroundColor: "rgba(22,163,74,.75)", borderRadius: 4, maxBarThickness: 26, order: 1
          },
          {
            label: "ไม่ผ่าน", data: ms.map(function (m) { return m.fail; }), yAxisID: "y",
            stack: "n", backgroundColor: "rgba(239,68,68,.72)", borderRadius: 4, maxBarThickness: 26, order: 1
          },
          {
            label: "รอ", data: ms.map(function (m) { return m.wait; }), yAxisID: "y",
            stack: "n", backgroundColor: "rgba(245,158,11,.6)", borderRadius: 4, maxBarThickness: 26, order: 1
          }
        ]
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        layout: { padding: { top: 6, right: 4 } },
        scales: {
          y: {
            beginAtZero: true, stacked: true, grid: GRID, border: { display: false },
            ticks: { font: { size: 11 }, color: "#5a6a61", precision: 0 }
          },
          y1: {
            position: "right", min: 0, max: 100, grid: { drawOnChartArea: false }, border: { display: false },
            ticks: { font: { size: 11 }, color: "#5a6a61", stepSize: 25, callback: function (v) { return v + "%"; } }
          },
          x: Object.assign({}, AXIS, { stacked: true })
        },
        plugins: {
          legend: LEGEND,
          tooltip: Object.assign({}, TIP, {
            callbacks: {
              label: function (c) {
                if (c.datasetIndex === 0) return " อัตราผ่าน: " + (ms[c.dataIndex].rate === null ? "—" : pct(ms[c.dataIndex].rate, 1));
                return " " + c.dataset.label + ": " + nf(c.parsed.y) + " คัน";
              },
              afterBody: function (items) {
                var m = ms[items[0].dataIndex];
                return ["รับเข้าในเดือนนี้ " + nf(m.total) + " คัน"];
              }
            }
          })
        }
      }
    });
  }

  /* ---------- เมนู / สลับหน้า ---------- */
  var VIEWS = ["dash", "kpi1", "kpi2", "kpi3", "kpi4", "kpi5"];
  var VIEW_TITLES = {
    dash: "Dashboard KPI รวม",
    kpi1: "ข้อ 1  KPI เสียหาย WH",
    kpi2: "ข้อ 2 KPI ข้อมูลจัดการสินค้า",
    kpi3: "ข้อ 3 KPI ส่งเบิกสินค้า (ไม่มีสินค้า / ส่งพ่นสี)",
    kpi4: "ข้อ 4 KPI ติดตามรายการรอรถซ่อม",
    kpi5: "ข้อ 5 KPI Stock Control"
  };
  var currentView = "dash";

  /* สร้างกราฟเฉพาะหน้าที่แสดงอยู่ — กราฟที่อยู่ใน div ที่ display:none จะมีความสูง 0
     (กราฟแนวโน้ม KPI ย้ายไปอยู่บนหน้าแรกแล้ว) */
  function renderActiveCharts() {
    destroyCharts();
    if (currentView === "kpi1") renderChart();
    else if (currentView === "kpi2") renderAllocCharts();
    else if (currentView === "kpi3") renderPickChart();
    else if (currentView === "kpi4") renderAgingChart();
    else if (currentView === "kpi5") renderStockCtrlChart();
  }

  function showView(v) {
    if (VIEWS.indexOf(v) < 0) v = "dash";
    currentView = v;
    VIEWS.forEach(function (id) {
      var sec = document.getElementById("view-" + id);
      if (!sec) return;
      sec.style.display = id === v ? "block" : "none";
      sec.classList.remove("is-in");
    });
    var cur = document.getElementById("view-" + v);
    if (cur) {
      void cur.offsetWidth; /* reflow เพื่อเริ่มแอนิเมชันใหม่ทุกครั้งที่สลับหน้า */
      cur.classList.add("is-in");
      countUp(cur);
    }
    var nav = document.getElementById("nav");
    if (nav) {
      Array.prototype.forEach.call(nav.querySelectorAll(".nav-item"), function (b) {
        var on = b.getAttribute("data-view") === v;
        b.classList.toggle("active", on);
        /* บอกเทคโนโลยีช่วยอ่านว่าหน้านี้คือหน้าปัจจุบัน */
        if (on) b.setAttribute("aria-current", "page");
        else b.removeAttribute("aria-current");
      });
    }
    var ttl = document.getElementById("ttl");
    if (ttl) ttl.textContent = VIEW_TITLES[v];
    renderActiveCharts();
    window.scrollTo(0, 0);
  }

  /* ปุ่มย่อ/ขยาย sidebar (PC) — จำค่าไว้ในเครื่องผู้ใช้ ถ้าเก็บไม่ได้ก็แค่ไม่จำ */
  function wireSide() {
    var btn = document.getElementById("btnSide");
    if (!btn) return;
    var lbl = btn.querySelector("span");
    function apply(mini) {
      document.body.classList.toggle("side-mini", mini);
      btn.setAttribute("aria-expanded", mini ? "false" : "true");
      btn.setAttribute("aria-label", mini ? "ขยายเมนู" : "ย่อเมนู");
      btn.title = mini ? "ขยายเมนู" : "ย่อเมนู";
      if (lbl) lbl.textContent = mini ? "ขยายเมนู" : "ย่อเมนู";
    }
    var saved = false;
    try { saved = localStorage.getItem("kpiwh.sideMini") === "1"; } catch (e) { /* ไม่มี storage */ }
    apply(saved);
    btn.addEventListener("click", function () {
      var mini = !document.body.classList.contains("side-mini");
      apply(mini);
      try { localStorage.setItem("kpiwh.sideMini", mini ? "1" : "0"); } catch (e) { /* ไม่มี storage */ }
    });
  }

  function wireNav() {
    var nav = document.getElementById("nav");
    if (!nav) return;
    Array.prototype.forEach.call(nav.querySelectorAll(".nav-item"), function (b) {
      b.addEventListener("click", function () {
        showView(b.getAttribute("data-view"));
      });
    });
  }

  /* ---------- refresh ---------- */
  /* โหลดไม่สำเร็จ: เปิดจากแคช → คงข้อมูลเดิม · ยังไม่มีข้อมูล → บอกผู้ใช้ พร้อมปุ่มลองใหม่ */
  function loadFailed(err) {
    if (!isLoading()) { toast("โหลดข้อมูลล่าสุดไม่สำเร็จ — แสดงข้อมูลเดิมไว้ก่อน"); return; }
    D = { meta: { builtAt: "—" }, months: [], year: null, incidents: [], typeStats: [], locationStats: [],
          skuStats: [], alloc: null, aging: null, pick: null, stockCtrl: null, warnings: [],
          error: "โหลดข้อมูลไม่สำเร็จ: " + (err && err.message ? err.message : String(err)), errorKind: "load" };
    renderAll();
  }

  function refreshNow() {
    if (!hasServer()) {
      if (isLoading()) loadFailed(apiErr("ยังไม่ได้ตั้งค่าที่อยู่เซิร์ฟเวอร์ (API_URL ใน config.js)"));
      return;
    }
    /* GitHub Pages: ขอข้อมูลแคชจากเซิร์ฟเวอร์ก่อน (เร็ว) แล้วค่อยตัดสินว่าต้องดึงสดหรือไม่ */
    if (!BOOTED) {
      BOOTED = true;
      setBusy(true);
      RUN()
        .withSuccessHandler(function (data) { setBusy(false); if (data && data.meta) { D = data; renderAll(); } refreshNow(); })
        .withFailureHandler(function (err) { setBusy(false); loadFailed(err); })
        .boot();
      return;
    }
    /* หน้าเปิดจากข้อมูลสดอยู่แล้ว → ไม่ต้องอ่านชีตซ้ำ (ลดเวลา/โควตาฝั่งเซิร์ฟเวอร์ครึ่งหนึ่ง)
       ถ้าเปิดจากแคช → แสดงทันที แล้วดึงข้อมูลสดเบื้องหลังมาแทน */
    if (!(D && D.meta && D.meta.cached)) return;
    /* แคชยังใหม่ (trigger อุ่นแคชทุก 10 นาที) → ไม่ต้องอ่านทุกไฟล์ซ้ำ · กดปุ่มรีเฟรชเมื่อต้องการข้อมูลสด */
    var m0 = D.meta;
    if (!m0.loading && (m0.cacheAgeSec || 0) < (m0.refetchAfterSec || 660)) return;
    setBusy(true);
    RUN()
      .withSuccessHandler(function (data) { setBusy(false); if (data && data.meta) { D = data; renderAll(); } })
      .withFailureHandler(function (err) { setBusy(false); loadFailed(err); })
      .getData();
  }

  function wireRefresh() {
    var btn = document.getElementById("btnRefresh");
    btn.addEventListener("click", function () {
      btn.classList.add("loading"); btn.disabled = true;
      var lbl = btn.querySelector("span"); var old = lbl.textContent; lbl.textContent = "กำลังโหลด…";
      setBusy(true);
      try {
        RUN().withSuccessHandler(function (data) {
          setBusy(false);
          if (data && data.meta) { D = data; renderAll(); toast("อัปเดตข้อมูลล่าสุดแล้ว"); }
          btn.classList.remove("loading"); btn.disabled = false; lbl.textContent = old;
        }).withFailureHandler(function (err) {
          setBusy(false);
          btn.classList.remove("loading"); btn.disabled = false; lbl.textContent = old;
          alert("รีเฟรชไม่สำเร็จ: " + (err && err.message ? err.message : err));
        }).getData();
      } catch (e) {
        btn.classList.remove("loading"); btn.disabled = false; lbl.textContent = old;
      }
    });
  }

  function renderAll() {
    /* เนื้อหาบล็อกถูกสร้างใหม่ทุกครั้ง → canvas เก่าหายไป ต้องทิ้ง instance เก่าด้วย */
    destroyCharts();
    renderHeader(); renderError(); renderWarnings();
    renderKpiBlocks();
    renderCardsInto("cards1");
    renderTypeCards(); renderMonths();
    initFilters(); wireFilters(); syncTypeCards(); renderIncidents();
    wireAgingFilters(); renderAgingRows();
    wirePickFilters();
    renderNotes(); renderActiveCharts();
    countUp(document.getElementById("view-" + currentView));
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      renderAll(); showView("dash"); wireSide(); wireRefresh(); wireNav(); wireActions(); refreshNow();
    });
  } else {
    renderAll(); showView("dash"); wireSide(); wireRefresh(); wireNav(); wireActions(); refreshNow();
  }
})();
