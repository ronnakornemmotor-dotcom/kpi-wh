/**
 * KPI ความเสียหายจากการจัดเก็บใน WH — เว็บแอป (อ่าน + แก้ไขข้อมูล)
 * =====================================================================
 * โครงสร้าง 2 ชีต
 *   1) "KPI เสียหาย WH"  = ทะเบียนเหตุสินค้าเสียหาย 12 คอลัมน์
 *      แถว 3 = ปีรายงาน | แถว 4 = เป้าหมาย KPI | แถว 6 = หัวตาราง | แถว 7+ = ข้อมูล
 *   2) "สรุป KPI เสียหาย" = สรุปรายเดือน 6 คอลัมน์
 *      แถว 1 = หัวตาราง | แถว 2-13 = ม.ค. .. ธ.ค.
 *      เดือน = วันที่จริง 1 ของเดือน (แสดงเป็นชื่อเดือนไทย)
 *      สต็อกสิ้นเดือน = พนักงานกรอกเอง
 *      เสียหายรวม = สูตร SUMIFS อ่านจากชีททะเบียนเหตุ
 *      KPI / เป้าหมาย / สถานะ = สคริปต์นี้เป็นผู้คำนวณ
 *
 * กติกาสถานะ (ตามที่กำหนด)
 *   สต็อกสิ้นเดือนว่าง หรือเป็น 0  → "รอกรอกสต็อก"
 *   เป้าหมายว่าง / อ่านเป็นตัวเลขไม่ได้ → "รอตั้งเป้าหมาย"
 *   ABS(KPI) <= เป้าหมาย            → "ผ่าน"
 *   อื่น ๆ                            → "ไม่ผ่าน"
 *   เป้าหมาย 0% ใช้ได้ (นโยบายไม่ยอมให้เสียหายแม้ 1 ชิ้น) — ความเสียหายใด ๆ จะ "ไม่ผ่าน"
 *   สต็อกติดลบไม่เปลี่ยนสถานะ แต่ได้ธงเตือน "ตรวจสอบข้อมูล" แยกอีกชั้น
 *
 * ตัวเว็บจะเขียนกลับชีตเฉพาะเมื่อผู้ใช้สั่งจากหน้าเว็บ:
 *   - เพิ่ม / แก้ไข / ลบรายการในทะเบียนเหตุ (saveIncident / deleteIncident)
 *   - กำหนดเป้าหมาย KPI (saveTarget)
 *   - อัปเดตสต็อกสิ้นเดือนรายเดือนในชีตสรุป (saveMonthStock)
 *   - ตั้งเป้าหมาย KPI ข้อ 3 (savePickConfig) — ข้อมูลข้อ 3 อ่านจากไฟล์สถานะการส่งเบิกสินค้า (อ่านอย่างเดียว)
 * ส่วน setupSheetsRun() ยังต้องเรียกด้วยมือเพื่อสร้างโครงสร้างชีต
 */


/* =======================================================================
 * CONFIG
 * ==================================================================== */

var INCIDENT_SHEET = 'KPI เสียหาย WH';
var SUMMARY_SHEET  = 'สรุป KPI เสียหาย';

var INCIDENT_META_ROW_YEAR   = 3;   // A3 = "ปีรายงาน"     | B3 = ปี
var INCIDENT_META_ROW_TARGET = 4;   // A4 = "เป้าหมาย KPI" | B4 = %
var INCIDENT_HEADER_ROW      = 6;   // 1-based
var INCIDENT_DATA_ROW        = 7;   // 1-based

var SUMMARY_HEADER_ROW = 1;         // 1-based
var SUMMARY_DATA_ROW   = 2;         // 1-based

var MONTHS_PER_YEAR  = 12;
var MAX_SCAN_ROW     = 2000;        // กันการอ่านชีตที่ยาวผิดปกติ

/* รูปแบบวันที่แสดงเป็นชื่อเดือนไทย (LCID 0x404 = 1030 = th-TH) */
var TH_MONTH_FORMAT = '[$-404]mmmm';

/* KPI/เป้าหมาย เก็บเป็น "จุดเปอร์เซ็นต์" เช่น 0.18 = 0.18% จึงต้องใช้ % แบบตัวอักษร ไม่ใช่ 0.000% */
var PCT_NUMFMT = '0.000"%"';

/* อักษรย่อเดือนภาษาไทย → เลขเดือน (ใช้ตอนชื่อเดือนมาเป็นข้อความแทนวันที่) */
var TH_MONTHS = [
  { key: 'ม.ค.', m: 1 }, { key: 'ก.พ.', m: 2 }, { key: 'มี.ค.', m: 3 },
  { key: 'เม.ย.', m: 4 }, { key: 'พ.ค.', m: 5 }, { key: 'มิ.ย.', m: 6 },
  { key: 'ก.ค.', m: 7 }, { key: 'ส.ค.', m: 8 }, { key: 'ก.ย.', m: 9 },
  { key: 'ต.ค.', m: 10 }, { key: 'พ.ย.', m: 11 }, { key: 'ธ.ค.', m: 12 }
];

/* หัวคอลัมน์ชีตสรุป — อ่านตามชื่อ ไม่ตายตัวตำแหน่ง */
var SUMMARY_FIELDS = [
  { key: 'month',  label: 'เดือน',              match: ['เดือน'] },
  { key: 'stock',  label: 'สต็อกสิ้นเดือน (ชิ้น)', match: ['สต็อกสิ้นเดือน'] },
  { key: 'damage', label: 'เสียหายรวม (ชิ้น)',    match: ['เสียหายรวม'] },
  { key: 'kpi',    label: 'KPI',                 match: ['KPI'] },
  { key: 'target', label: 'เป้าหมาย',            match: ['เป้าหมาย'] },
  { key: 'status', label: 'สถานะ',               match: ['สถานะ'] }
];

/* สเปกหัวตารางทะเบียนเหตุ — อ่านตามชื่อหัวคอลัมน์ */
var INCIDENT_FIELDS = [
  { key: 'date', label: 'วันที่พบ', match: ['วันที่พบ'] },
  { key: 'container', label: 'เลขตัวถัง', match: ['เลขตัวถัง'] },
  { key: 'sku', label: 'SKU', match: ['SKU'] },
  { key: 'product', label: 'รายละเอียดสินค้า', match: ['รายละเอียดสินค้า'] },
  { key: 'qty', label: 'จำนวนเสียหาย (ชิ้น)', match: ['จำนวนเสียหาย'] },
  { key: 'location', label: 'พื้นที่/Location', match: ['พื้นที่', 'Location'] },
  { key: 'damageType', label: 'ประเภทความเสียหาย', match: ['ประเภทความเสียหาย'] },
  { key: 'cause', label: 'สาเหตุ', match: ['สาเหตุ'] },
  { key: 'fix', label: 'การแก้ไขทันที', match: ['การแก้ไขทันที'] },
  { key: 'owner', label: 'ผู้รับผิดชอบ', match: ['ผู้รับผิดชอบ'] },
  { key: 'status', label: 'สถานะ',               match: ['สถานะ'] },
  { key: 'note', label: 'หมายเหตุ',             match: ['หมายเหตุ'] }
];

/* =======================================================================
 * CONFIG — ข้อ 2: DAT การจัดสินค้า
 * ชีตข้อมูลดิบเป็น CSV ที่ผู้ใช้ import เข้าแท็บนี้เอง (หัวตารางแถว 1)
 * ==================================================================== */

var ALLOC_SHEET = 'ข้อมูลการจัดสินค้า';
/* ปุ่มลัด "เปิดชีต" ในหน้าข้อ 2 — แท็บข้อมูลการจัดสินค้า (Script Property "ALLOC_SHEET_URL" ทับได้) */
var ALLOC_SHEET_URL = '';   // ตั้งใน Script Property "ALLOC_SHEET_URL"

/* เกณฑ์ "ช้า" = DAT มากกว่า 2 วัน (ตรงกับฐานการจัดกลุ่ม "เกณฑ์ DAT 0–2 วัน" ในไฟล์) */
var ALLOC_DAT_MIN = 2;

/* ลำดับวัน/เดือน/ปี — ยืนยันจากไฟล์จริงแล้ว: 4,925 แถวมีช่องแรก > 12
   และช่องเดือนไม่เคยเกิน 12 จึงเป็น วัน/เดือน/ปี ชัดเจน
   ถ้าไฟล์ที่ export ครั้งถัดไปกลับมาเป็น เดือน/วัน/ปี แอปจะตรวจจับและเตือน */
var ALLOC_DATE_ORDER = 'dmy';

var ALLOC_SCAN_ROW = 20000;   // ไฟล์จริง 7,863 แถว เผื่อโตขึ้น
var ALLOC_CHUNK = 2000;       // อ่านทีละก้อน กันช้า/ชนขีดจำกัดของ Apps Script

/* ช่องทางที่แสดงเป็นคอลัมน์ถาวร (เรียงตามที่ผู้ใช้ขอ)
   ช่องทางที่ไม่อยู่ในรายการนี้จะถูกรวมเป็นคอลัมน์ "อื่นๆ" อัตโนมัติ
   เพื่อให้ผลรวมทุกช่องทางเท่ากับยอดรวมของเดือนเสมอ ไม่มีตัวเลขหาย */
var ALLOC_CHANNELS = ['MT(HP)', 'MT(SC)', 'MT(CP)', 'DR', 'Online', 'ลูกค้าทั่วไป', 'Service'];
var ALLOC_OTHER_CHANNEL = 'อื่นๆ';

/* Status ในไฟล์แยกเป็น FG / SP — ข้อ 2 นับเฉพาะ FG
   แถว SP ถูกตัดทิ้งตั้งแต่ต้นใน aggregateAlloc_() จึงไม่อยู่ในตัวเลขใด ๆ ของข้อ 2 */
var ALLOC_STATUSES = ['FG'];

/* เป้าหมาย KPI ข้อ 2 (%) — % ทันเวลา (FG ที่ DAT ≤ 2 วัน ÷ FG ทั้งหมด) ต้องไม่ต่ำกว่าค่านี้
   (เดิม 14/11/2569 = % งานช้า ≤ 10 · เปลี่ยน 17/12/2569 = % ทันเวลา ≥ 90) แก้ได้ด้วย Script Property "ALLOC_KPI_TARGET" */
var ALLOC_DEFAULT_TARGET = 90;

/* สาเหตุของงานที่ยังไม่ช้า — ใช้ตัดออกจากรายงาน DAT>2 */
var ALLOC_ONTIME_CAUSE = 'ทันเวลา';

/* หัวคอลัมน์ชีตข้อมูลการจัดสินค้า — อ่านตามชื่อ ไม่ตายตัวตำแหน่ง */
var ALLOC_FIELDS = [
  { key: 'order',   label: 'เลขที่ออเดอร์',        match: ['No.', 'no.'] },
  { key: 'channel', label: 'ช่องทาง',              match: ['ช่องทาง'] },
  { key: 'date',    label: 'Posting Date',         match: ['PostingDate'] },
  { key: 'dat',     label: 'DAT',                  match: ['DAT'] },
  { key: 'status',  label: 'Status',               match: ['Status'] },
  { key: 'cause',   label: 'สาเหตุล่าช้า (จัดกลุ่ม)', match: ['สาเหตุล่าช้า(จัดกลุ่ม)', 'สาเหตุล่าช้า'] }
];

/* =======================================================================
 * CONFIG — ข้อ 4: KPI งานซ่อม (รถรอซ่อม)
 * แหล่งข้อมูล = ไฟล์ Google Sheets "บันทึกรายการรถรอซ่อม" แท็บ DATA (อีกไฟล์หนึ่ง)
 * แอปนี้ "อ่านอย่างเดียว" — การเพิ่ม/แก้ไขรายการทำในระบบบันทึกรายการรถรอซ่อมเท่านั้น
 * วันทำการและผล KPI คำนวณที่หน้าเว็บตามกติกาในหัวข้อ "ข้อ 4" ด้านล่าง (ไม่ใช้ KPI Status ของต้นทาง)
 * ==================================================================== */

/* ID ของไฟล์ "บันทึกรายการรถรอซ่อม" — เปลี่ยนได้ที่ Script Property "REPAIR_SS_ID" */
var REPAIR_SS_ID = '';   // ตั้งใน Script Property "REPAIR_SS_ID"
var REPAIR_SHEET = 'DATA';
var REPAIR_SCAN_ROW = 5000;

/* เป้าหมาย KPI (%) — ค่าที่ตั้งจากหน้าเว็บเก็บใน Script Property "REPAIR_KPI_TARGET" */
var REPAIR_DEFAULT_TARGET = 90;

/* หัวคอลัมน์ในแท็บ DATA (หาตำแหน่งจากชื่อหัว ไม่ผูกกับตัวอักษรคอลัมน์) */
var REPAIR_COLS = {
  id: 'ID',
  itemNo: 'Item No.',
  product: 'Description',
  serial: 'Serial No.',
  qty: 'Quantity',
  ticket: 'Ticket',
  from: 'Received from',
  received: 'Date in',
  inspect: 'ผลการตรวจสอบ',
  action: 'action',
  symptom: 'อาการที่พบ',
  repairStatus: 'สถานะ',
  tech: 'Name',
  repairDate: 'วันที่ซ่อม',
  pdStatus: 'สถานะ PD',
  closed: 'Completed At'
};

/* เกณฑ์ KPI งานซ่อม (วันทำการ) — ≤ REPAIR_KPI_DAYS = ผ่าน
   งานที่ยังไม่ปิดและนับได้ REPAIR_NEAR_DAYS ถึง REPAIR_KPI_DAYS วัน = ใกล้ครบกำหนด */
var REPAIR_KPI_DAYS = 7;
var REPAIR_NEAR_DAYS = 5;

/* สถานะที่ถือว่า "ปิดงาน" (โอนเข้าคลังแล้ว) — "ซ่อมจบแล้ว รอรับเข้าคลัง" ยังไม่ปิด */
var REPAIR_DONE_STATUS = 'โอนย้ายเข้าคลัง';


/* =======================================================================
 * CONFIG — ข้อ 3: KPI ส่งเบิกสินค้า (ไม่มีสินค้า / ส่งพ่นสี)
 * แหล่งข้อมูล = ไฟล์ "สถานะการส่งเบิกสินค้า" แท็บ "ส่งเบิกสินค้า" (อีกไฟล์หนึ่ง · อ่านอย่างเดียว)
 * กติกา (ตกลงกับผู้ใช้ 11/11/2569 · แก้ฐาน KPI 13/11/2569)
 *   ส่งพ่นสี   = สถานะ "ส่งพ่นสี" หรือ "ระบุเหตุผล" / "ระบุ SKU 1" มีคำว่า "พ่นสี"
 *   ไม่มีสินค้า = ไม่ใช่ส่งพ่นสี และ "ระบุ SKU 1" ไม่ว่าง (กรอกทุกครั้งที่สถานะ = ไม่มีสินค้า)
 *   ตัดออก     = Ticket หรือ Onsite มีคำว่า "ฝากส่ง" · รอบวันที่เบิกก่อน PICK_START
 *   วันทำการ   = นับจากวันถัดจาก "รอบวันที่เบิกสินค้า" ถึง "วัน เวลา แพ็กสินค้า" (ไม่นับ ส-อา + REPAIR_HOLIDAYS)
 *   ฐาน 100%   = ทุกรายการเบิก (ทีละแถว) ที่รอบเบิก ≥ PICK_START และไม่ใช่ฝากส่ง → pick.base {"yyyy-MM-dd|platform": n}
 *   ไม่ผ่าน    = ไม่มีสินค้า ≥ 2 วันทำการ · ส่งพ่นสี ≥ 5 วันทำการ (แพ็กแล้วเกิน หรือยังไม่แพ็กแต่ถึงเกณฑ์ = ไม่ผ่านทันที)
 *   KPI        = (ทุกรายการเบิก − ไม่ผ่าน) ÷ ทุกรายการเบิก
 * ==================================================================== */
var PICK_SS_ID = '';   // Script Property "PICK_SS_ID" ทับได้
var PICK_SHEET = 'ส่งเบิกสินค้า';
var PICK_START = '2026-08-01';            // Script Property "PICK_START" (yyyy-MM-dd) ทับได้
var PICK_NOSTOCK_DAYS = 2;
var PICK_PAINT_DAYS = 5;
var PICK_DEFAULT_TARGET = 90;             // Script Property "PICK_KPI_TARGET"
var PICK_EXCLUDE_WORD = 'ฝากส่ง';
var PICK_PAINT_WORD = 'พ่นสี';
var PICK_COLS = {
  ticket: 'เลขที่เอกสาร(Tikket)',
  onsite: 'Onsite',
  platform: 'Platfrom',
  round: 'รอบวันที่เบิกสินค้า',
  status: 'สถานะ',
  sku1: 'ระบุ SKU 1',
  packAt: 'วัน เวลา แพ็กสินค้า',
  reason: 'ระบุเหตุผล'
};


/* CONFIG — ข้อ 5: KPI Stock Control */
var STOCKCTRL_SHEET = 'KPI Stock Control';
var STOCKCTRL_HEADER_ROW = 1;
var STOCKCTRL_DATA_START = 2;
var STOCKCTRL_SCAN_ROW = 200;

var STOCKCTRL_CFG = {
  targetRow: 1, targetCol: 16, targetValCol: 17,   // P1 = ป้าย, Q1 = เป้าหมาย %
  targetLabel: 'เป้าหมายอัตราของขาด (%)'
};
var STOCKCTRL_DEFAULT_TARGET = 5; // เปอร์เซ็นต์

var STOCKCTRL_FIELDS = [
  { key: 'month', label: 'เดือน', col: 1, type: 'text' },
  { key: 'issued', label: 'จำนวนรายการเบิกทั้งหมด', col: 2, type: 'num' },
  { key: 'short', label: 'จำนวนรายการที่ไม่มีสินค้าส่ง', col: 3, type: 'num' },
  { key: 'kpi', label: 'อัตราของขาด (KPI)', col: 4, type: 'calc' },
  { key: 'status', label: 'สถานะ', col: 5, type: 'calc' }
];

var STOCKCTRL_MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
var STOCKCTRL_TOTAL_LABEL = 'รวม/YTD';

/* สถานะที่แอปคำนวณเอง */
var ST_PASS     = 'ผ่าน';
var ST_FAIL     = 'ไม่ผ่าน';
var ST_PENDING  = 'รอกรอกสต็อก';
var ST_NOTARGET = 'รอตั้งเป้าหมาย';
var ST_NODATA   = 'ไม่มีข้อมูล';

/* ป้ายกำกับธงเตือนคุณภาพข้อมูล (แยกจากสถานะ) */
var FLAG_LABEL = 'ตรวจสอบข้อมูล';

/* เป้าหมาย KPI เริ่มต้น (หน่วยเปอร์เซ็นต์ — 0.5 = 0.500%)
   ใช้เฉพาะเมื่อเซลล์ B4 ว่างหรือเป็นข้อความที่อ่านเป็นตัวเลขไม่ได้
   ค่า 0 ที่ผู้ใช้ตั้งเองถือว่าใช้ได้ (นโยบายไม่ยอมให้เสียหายแม้ 1 ชิ้น) จึงไม่ถูกเขียนทับ
   ตั้ง KPI_TARGET_AUTO = false ถ้าไม่ต้องการให้เขียนค่าเริ่มต้นอัตโนมัติเลย */
var KPI_TARGET_PCT = 0.5;
var KPI_TARGET_AUTO = true;

/* โลโก้มุมซ้ายบน — ใส่ URL รูป (PNG/SVG ที่เปิดได้สาธารณะ เช่น ลิงก์รูปใน Google Drive แบบแชร์)
   เว้นว่าง = ใช้ LOGO.jpg (EM) ที่ฝังไว้ใน Index.html แล้ว (.logo-em) */
var LOGO_URL = '';

/* แคชข้อมูลที่ประมวลผลแล้ว — เปิดหน้าเว็บได้ทันทีจากแคช แล้วหน้าเว็บดึงข้อมูลสดเบื้องหลังมาแทน
   ทุกครั้งที่ loadData() สร้างข้อมูลสด (รีเฟรช/บันทึก/ลบ) จะเขียนแคชใหม่ทันที
   ตั้ง PAYLOAD_CACHE_SEC = 0 เพื่อปิดแคช (กลับไปอ่านสดทุกครั้งที่เปิด URL) */
var PAYLOAD_CACHE_SEC = 1800;   // 30 นาที — นานกว่ารอบ trigger (10 นาที) แคชจึงไม่หมดระหว่างรอบ

/* อุ่นแคชล่วงหน้า: trigger รัน warmCache() ทุก WARM_EVERY_MIN นาที → ผู้ใช้เปิดเว็บเจอแคชเสมอ
   หน้าเว็บดึงข้อมูลสดซ้ำเบื้องหลังเฉพาะเมื่อแคชอายุเกิน REFETCH_AFTER_SEC
   ติดตั้งครั้งเดียว: เลือกฟังก์ชัน installWarmCacheTrigger แล้วกด Run */
var WARM_EVERY_MIN = 10;
var REFETCH_AFTER_SEC = 660;
var PAYLOAD_CACHE_KEY = 'kpiwh_payload_v2';   // v2: ข้อ 3 เพิ่ม pick.base
var PAYLOAD_CACHE_CHUNK = 90000;   // CacheService รับได้ไม่เกิน 100KB ต่อคีย์


/* =======================================================================
 * ENTRY POINTS
 * ==================================================================== */

/**
 * จุดเข้าเว็บแอป — ฝังข้อมูลไว้ในหน้าเลย เพื่อให้แสดงผลได้ทันทีโดยไม่ต้องรอ fetch
 * ถ้ามีแคช (meta.cached = true) หน้าเว็บจะแสดงทันที แล้วเรียก getData() เบื้องหลัง
 * เพื่อแทนที่ด้วยข้อมูลสด — ตัวเลขจึงไม่ค้างค่าเก่าแม้เปิดจากแคช
 * ถ้าไม่มีแคช สร้างข้อมูลสดตามเดิม และหน้าเว็บจะไม่อ่านชีตซ้ำ
 */
function doGet(e) {
  /* มี ?action= → ตอบ JSON ให้หน้าเว็บบน GitHub Pages (อ่านอย่างเดียว) */
  var p = (e && e.parameter) || {};
  if (p.action) return jsonOut_(api_({ action: String(p.action) }));

  /* ไม่มีแคช (เช่น หลัง deploy ใหม่) → ส่งหน้าเปล่าทันที แล้วให้หน้าเว็บดึงข้อมูลเบื้องหลัง
     เดิมรอ loadData() ก่อนส่ง HTML ทำให้จอขาวนานระหว่างอ่านทุกไฟล์ */
  var payload = readPayloadCache_() || loadingPayload_();

  var t = HtmlService.createTemplateFromFile('Index');
  t.bootData = JSON.stringify(payload);
  t.logoUrl = LOGO_URL || '';
  return t.evaluate()
    .setTitle('KPI ความเสียหายจากการจัดเก็บใน WH')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
}

/* =======================================================================
 * JSON API — ใช้ได้ทั้งหน้า GitHub Pages (fetch) และหน้า Apps Script เดิม (google.script.run.api)
 *   GET  ?action=boot | getData                     → อ่าน ไม่ต้องใช้ PIN
 *   POST body (text/plain) = {"action","args","pin"} → เขียน ต้องใช้ PIN
 *   ตอบกลับเสมอ { ok, data, message, code }
 * PIN อยู่ใน Script Property "EDIT_PIN" (ไม่อยู่ในโค้ด) — ไม่ตั้ง = ปิดการแก้ไขทั้งหมด
 * ==================================================================== */

var API_READ = {
  boot: function () { return readPayloadCache_() || loadingPayload_(); },
  getData: function () { return loadData(); }
};

var API_WRITE = {
  saveTarget:          function (a) { return saveTarget_(a); },
  saveMonthStock:      function (a) { return saveMonthStock_(a); },
  saveIncident:        function (a) { return saveIncident_(a); },
  deleteIncident:      function (a) { return deleteIncident_(a); },
  saveAgingConfig:     function (a) { return saveAgingConfig_(a); },
  saveAllocConfig:     function (a) { return saveAllocConfig_(a); },
  savePickConfig:      function (a) { return savePickConfig_(a); },
  saveStockCtrlMonth:  function (a) { return saveStockCtrlMonth_(a); },
  saveStockCtrlConfig: function (a) { return saveStockCtrlConfig_(a); }
};

var PIN_MAX_FAILS = 10;        // ผิดเกินนี้ภายในช่วงเวลา → พักการแก้ไข
var PIN_LOCK_SEC = 900;        // 15 นาที
var PIN_FAIL_KEY = 'kpiwh_pinfail';

function doPost(e) {
  var req;
  try { req = JSON.parse((e && e.postData && e.postData.contents) || '{}'); }
  catch (err) { return jsonOut_({ ok: false, code: 'BAD_REQUEST', message: 'รูปแบบคำขอไม่ถูกต้อง', data: null }); }
  return jsonOut_(api_(req || {}));
}

/** เรียกจากหน้า Apps Script เดิมผ่าน google.script.run.api(req) — ใช้กติกาเดียวกับ fetch */
function api(req) {
  return JSON.stringify(api_(req || {}));
}

function api_(req) {
  var action = String(req.action || '');
  try {
    if (Object.prototype.hasOwnProperty.call(API_READ, action)) {
      return { ok: true, data: API_READ[action](), message: '' };
    }
    if (Object.prototype.hasOwnProperty.call(API_WRITE, action)) {
      checkPin_(req.pin);
      return { ok: true, data: API_WRITE[action](req.args), message: '' };
    }
    return { ok: false, code: 'UNKNOWN_ACTION', message: 'ไม่รู้จักคำสั่ง "' + action + '"', data: null };
  } catch (err) {
    return { ok: false, code: (err && err.code) || 'ERROR', message: (err && err.message) ? err.message : String(err), data: null };
  }
}

function apiErr_(code, message) {
  var e = new Error(message);
  e.code = code;
  return e;
}

/** ตรวจ PIN ฝั่งเซิร์ฟเวอร์ + พักการแก้ไขเมื่อใส่ผิดติดกันหลายครั้ง */
function checkPin_(pin) {
  var want = '';
  try { want = PropertiesService.getScriptProperties().getProperty('EDIT_PIN') || ''; } catch (err) { want = ''; }
  if (!want) throw apiErr_('PIN_NOT_SET', 'ระบบยังไม่ได้ตั้ง PIN สำหรับแก้ไขข้อมูล — แจ้งผู้ดูแลให้ตั้ง Script Property ชื่อ EDIT_PIN');
  var cache = CacheService.getScriptCache();
  var fails = parseInt(cache.get(PIN_FAIL_KEY) || '0', 10) || 0;
  if (fails >= PIN_MAX_FAILS) throw apiErr_('PIN_LOCKED', 'ใส่ PIN ผิดหลายครั้ง ระบบพักการแก้ไขไว้ 15 นาที กรุณาลองใหม่ภายหลัง');
  if (String(pin === undefined || pin === null ? '' : pin).trim() !== String(want).trim()) {
    cache.put(PIN_FAIL_KEY, String(fails + 1), PIN_LOCK_SEC);
    Utilities.sleep(800);
    throw apiErr_('PIN_INVALID', 'PIN ไม่ถูกต้อง');
  }
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** ฟังก์ชันดูแลระบบ (สร้างชีต/ติดตั้ง trigger) — ให้รันได้เฉพาะเจ้าของจาก Apps Script editor
    กันคนที่เปิดเว็บแอปเรียกผ่าน google.script.run */
function requireOwner_() {
  var active = '', owner = '';
  try { active = Session.getActiveUser().getEmail() || ''; owner = Session.getEffectiveUser().getEmail() || ''; } catch (err) { /* ignore */ }
  if (!active || active !== owner) throw new Error('ฟังก์ชันนี้ต้องรันจาก Apps Script editor โดยเจ้าของสคริปต์เท่านั้น');
}

/** รันโดย time-driven trigger — สร้างข้อมูลสดแล้วเขียนแคช (loadData เขียนแคชให้เอง) */
function warmCache() {
  loadData();
}

/** ติดตั้ง trigger อุ่นแคชทุก WARM_EVERY_MIN นาที (ลบของเดิมก่อน กันซ้ำ) — กด Run ครั้งเดียว */
function installWarmCacheTrigger() {
  requireOwner_();
  removeWarmCacheTrigger();
  ScriptApp.newTrigger('warmCache').timeBased().everyMinutes(WARM_EVERY_MIN).create();
  warmCache();
  Logger.log('ติดตั้ง trigger warmCache ทุก ' + WARM_EVERY_MIN + ' นาทีแล้ว และอุ่นแคชรอบแรกเรียบร้อย');
}

/** ถอน trigger อุ่นแคช */
function removeWarmCacheTrigger() {
  requireOwner_();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'warmCache') ScriptApp.deleteTrigger(t);
  });
}

/** payload ว่างสำหรับเปิดหน้าทันที — meta.loading บอกหน้าเว็บให้เรียก getData() ต่อ */
function loadingPayload_() {
  var now = new Date();
  return {
    meta: {
      incidentSheetName: INCIDENT_SHEET, summarySheetName: SUMMARY_SHEET,
      year: null, targetPct: null, loading: true, cached: true, cacheAgeSec: 0, elapsedMs: 0,
      builtAt: Utilities.formatDate(now, 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss'), builtAtMs: now.getTime()
    },
    months: [], year: null, incidents: [], typeStats: [], locationStats: [], skuStats: [],
    alloc: null, aging: null, pick: null, stockCtrl: null, warnings: []
  };
}

/** ใช้ตอนกดปุ่มรีเฟรชในหน้าเว็บ — สร้างข้อมูลสด */
function getData() {
  return loadData();
}


/* =======================================================================
 * WRITE API — เพิ่ม / แก้ไข / ลบรายการ + กำหนดเป้าหมาย จากหน้าเว็บ
 * ทุกฟังก์ชันคืน payload ล่าสุด (รูปเดียวกับ getData) เพื่อให้หน้าเว็บวาดใหม่ทันที
 * ==================================================================== */

/**
 * ครอบงานเขียนด้วย Script Lock — กันสองแท็บกดบันทึกพร้อมกันแล้วแถวชนกัน
 * พร้อม flush ก่อนปล่อยล็อก เพื่อให้ loadData() อ่านค่าที่เพิ่งเขียนได้ทันที
 */
function withSheetLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    throw new Error('มีผู้ใช้อื่นกำลังบันทึกข้อมูลอยู่ กรุณารอสักครู่แล้วลองใหม่');
  }
  try {
    return fn();
  } finally {
    try { SpreadsheetApp.flush(); } catch (e) { /* ไม่มีสเปรดชีตที่ผูกอยู่ */ }
    lock.releaseLock();
  }
}

/**
 * กำหนดเป้าหมาย KPI (หน่วยเปอร์เซ็นต์ เช่น 0.5 = 0.500%)
 * ค่า 0 ใช้ได้ = นโยบายไม่ยอมให้เสียหายแม้ 1 ชิ้น
 * @param {number|string} pct
 * @return {Object} payload ล่าสุด
 */
function saveTarget_(pct) {
  var n = parseNum_(pct, null);
  if (n === null || !isFinite(n)) throw new Error('เป้าหมายต้องเป็นตัวเลข');
  if (n < 0) throw new Error('เป้าหมายต้องไม่ติดลบ (0 = ไม่ยอมให้เสียหายแม้ 1 ชิ้น)');
  if (n > 100) throw new Error('เป้าหมายต้องไม่เกิน 100%');

  return withSheetLock_(function () {
    var sh = openSheets_();
    var cell = sh.inc.getRange(INCIDENT_META_ROW_TARGET, 2);
    cell.setValue(n);
    tryNumFmt_(cell, PCT_NUMFMT, null, 'เป้าหมาย KPI');
    SpreadsheetApp.flush();
    return loadData();
  });
}

/**
 * อัปเดตสต็อกสิ้นเดือน (ชิ้น) ของเดือนหนึ่งในชีตสรุป — เขียนเฉพาะคอลัมน์ "สต็อกสิ้นเดือน"
 * คอลัมน์อื่น (เสียหายรวม/KPI/เป้าหมาย/สถานะ) เป็นสูตรหรือแอปคำนวณเอง จึงไม่แตะ
 * @param {Object} input  { row: แถวในชีตสรุป (1-based), stock: จำนวนเต็ม >= 0 หรือ "" = ล้างค่า }
 * @return {Object} payload ล่าสุด
 */
function saveMonthStock_(input) {
  var clean = input || {};
  var row = parseInt(clean.row, 10);
  var first = SUMMARY_DATA_ROW, lastRow = SUMMARY_DATA_ROW + MONTHS_PER_YEAR - 1;
  if (!isFinite(row) || row < first || row > lastRow) {
    throw new Error('แถวของเดือนไม่ถูกต้อง (ต้องอยู่ระหว่างแถว ' + first + '–' + lastRow + ')');
  }
  var raw = clean.stock === null || clean.stock === undefined ? '' : String(clean.stock).trim();
  var stock = null;
  if (raw !== '') {
    stock = parseNum_(raw, null);
    if (stock === null || !isFinite(stock)) throw new Error('สต็อกสิ้นเดือนต้องเป็นตัวเลข');
    if (stock < 0) throw new Error('สต็อกสิ้นเดือนต้องไม่ติดลบ');
    if (Math.round(stock) !== stock) throw new Error('สต็อกสิ้นเดือนต้องเป็นจำนวนเต็ม (ชิ้น)');
    if (stock > 1e9) throw new Error('สต็อกสิ้นเดือนมากเกินไป');
  }

  return withSheetLock_(function () {
    var sum = openSheets_().sum;
    // หาคอลัมน์จากชื่อหัว (เหมือน readSummary_) — ไม่เจอใช้คอลัมน์ B
    var lastCol = Math.max(2, sum.getLastColumn());
    var heads = sum.getRange(SUMMARY_HEADER_ROW, 1, 1, lastCol).getValues()[0].map(normKey_);
    var key = normKey_('สต็อกสิ้นเดือน'), col = 2;
    for (var i = 0; i < heads.length; i++) {
      if (heads[i] === key || heads[i].indexOf(key) === 0) { col = i + 1; break; }
    }
    if (normText_(sum.getRange(row, 1).getDisplayValue()) === '') {
      throw new Error('แถว ' + row + ' ในชีต "' + SUMMARY_SHEET + '" ไม่มีเดือน — กด "รีเฟรชข้อมูล" แล้วลองใหม่');
    }
    var cell = sum.getRange(row, col);
    if (stock === null) cell.clearContent();
    else {
      cell.setValue(stock);
      tryNumFmt_(cell, '#,##0', null, 'สต็อกสิ้นเดือน');
    }
    SpreadsheetApp.flush();
    return loadData();
  });
}

/**
 * เพิ่มหรือแก้ไขรายการในทะเบียนเหตุ
 * @param {Object} input
 *   row         {number|null}  แถวในชีต (1-based) — null = เพิ่มใหม่
 *   date        {string}       "YYYY-MM-DD" (หรือ dd/MM/yyyy)
 *   container   {string}       เลขตัวถัง
 *   sku         {string}
 *   product     {string}       รายละเอียดสินค้า
 *   qty         {number|string} จำนวนเสียหาย (ชิ้น) — ต้องเป็นจำนวนเต็ม > 0
 *   location    {string}
 *   damageType  {string}       ประเภทความเสียหาย
 *   cause       {string}       สาเหตุ (ช่องนี้ถูกใช้เป็น "ประเภท" ในกราฟ)
 *   fix         {string}
 *   owner       {string}
 *   status      {string}
 *   note        {string}
 * @return {Object} payload ล่าสุด
 */
function saveIncident_(input) {
  var data = input || {};
  var clean = normalizeIncident_(data);

  return withSheetLock_(function () {
    var sh = openSheets_();
    var sheet = sh.inc;
    var info = incidentMap_(sheet);
    var map = info.map;

    var row = clean.row;
    var last = sheet.getLastRow();

    if (row === null) {
      row = Math.max(last + 1, INCIDENT_DATA_ROW);
      if (row > MAX_SCAN_ROW) {
        throw new Error('ทะเบียนเหตุมียอดแถวเกินขีดจำกัดของแอป (' + MAX_SCAN_ROW +
          ' แถว) — กรุณาติดต่อผู้ดูแลระบบ');
      }
    } else if (row < INCIDENT_DATA_ROW || row > last) {
      throw new Error('ไม่พบแถวที่ต้องการแก้ไข (อาจถูกลบไปแล้ว) — กด "รีเฟรชข้อมูล" แล้วลองใหม่');
    }

    INCIDENT_FIELDS.forEach(function (f) {
      var col = map[f.key];
      if (col === undefined) return;
      sheet.getRange(row, col + 1).setValue(clean.values[f.key]);
    });

    /* รูปแบบวันที่/ตัวเลขเป็นเพียงการแสดงผล — ถ้าคอลัมน์มี "ประเภทคอลัมน์" จะตั้งไม่ได้ แต่ค่าไม่หาย */
    if (map.date !== undefined) {
      tryNumFmt_(sheet.getRange(row, map.date + 1), 'dd/MM/yyyy', null, 'วันที่พบ');
    }
    if (map.qty !== undefined) {
      tryNumFmt_(sheet.getRange(row, map.qty + 1), '#,##0', null, 'จำนวนเสียหาย');
    }

    SpreadsheetApp.flush();
    return loadData();
  });
}

/**
 * ลบรายการในทะเบียนเหตุ
 * @param {number} row แถวในชีต (1-based)
 * @return {Object} payload ล่าสุด
 */
function deleteIncident_(row) {
  var n = parseInt(row, 10);
  if (!isFinite(n) || n < INCIDENT_DATA_ROW) {
    throw new Error('แถวที่ต้องการลบไม่ถูกต้อง');
  }
  return withSheetLock_(function () {
    var sh = openSheets_();
    var last = sh.inc.getLastRow();
    if (n > last) {
      throw new Error('ไม่พบแถวที่ต้องการลบ (อาจถูกลบไปแล้ว) — กด "รีเฟรชข้อมูล" แล้วลองใหม่');
    }
    sh.inc.deleteRow(n);
    SpreadsheetApp.flush();
    return loadData();
  });
}

/** ตรวจและทำความสะอาดข้อมูลที่ส่งมาจากฟอร์ม */
function normalizeIncident_(d) {
  var out = { row: null, values: {} };
  var MAXLEN = 500;

  /* ---- แถว (null = เพิ่มใหม่) ---- */
  if (d.row !== null && d.row !== undefined && String(d.row).trim() !== '') {
    var row = parseInt(d.row, 10);
    if (!isFinite(row) || row < INCIDENT_DATA_ROW) throw new Error('แถวที่ต้องการแก้ไขไม่ถูกต้อง');
    out.row = row;
  }

  /* ---- วันที่ (ต้องเป็นวันที่จริง) ---- */
  out.values.date = parseInputDate_(d.date);

  /* ---- จำนวนเสียหาย ---- */
  var qty = parseNum_(d.qty, null);
  if (qty === null || !isFinite(qty)) throw new Error('จำนวนเสียหายต้องเป็นตัวเลข');
  if (qty <= 0) throw new Error('จำนวนเสียหายต้องมากกว่า 0 ชิ้น');
  if (Math.round(qty) !== qty) throw new Error('จำนวนเสียหายต้องเป็นจำนวนเต็ม (ชิ้น)');
  out.values.qty = qty;

  /* ---- ข้อความ ---- */
  ['container', 'sku', 'product', 'location', 'damageType', 'cause', 'fix', 'owner', 'status', 'note']
    .forEach(function (k) {
      out.values[k] = normText_(d[k]).slice(0, MAXLEN);
    });

  if (!out.values.container && !out.values.sku && !out.values.product) {
    throw new Error('กรุณากรอกอย่างน้อยหนึ่งช่อง: เลขตัวถัง / SKU / รายละเอียดสินค้า');
  }
  return out;
}

/** "YYYY-MM-DD" หรือ "dd/MM/yyyy" → Date (เที่ยงวัน กันปัญหาเขตเวลา) */
function parseInputDate_(v) {
  var s = normText_(v);
  if (s === '') throw new Error('กรุณาระบุวันที่พบ');

  var m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/);
  var y, mo, d;
  if (m) {
    y = parseInt(m[1], 10); mo = parseInt(m[2], 10); d = parseInt(m[3], 10);
  } else {
    m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})$/);
    if (!m) throw new Error('รูปแบบวันที่ไม่ถูกต้อง — ใช้ วว/ดด/ปปปป');
    d = parseInt(m[1], 10); mo = parseInt(m[2], 10); y = parseInt(m[3], 10);
    if (y < 100) y += (y > 69) ? 1900 : 2000;
  }
  if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2200)) {
    throw new Error('วันที่ไม่ถูกต้อง');
  }
  var dt = new Date(y, mo - 1, d, 12, 0, 0);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) {
    throw new Error('วันที่ไม่มีอยู่จริงในปฏิทิน');
  }
  return dt;
}

/**
 * หาแถวหัวตาราง + ตำแหน่งคอลัมน์ของทะเบียนเหตุ (0-based index)
 * ใช้อัลกอริทึมเดียวกับ readIncidents_ เพื่อให้อ่าน/เขียนตรงกัน
 */
function incidentMap_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), INCIDENT_FIELDS.length);
  var probeRows = Math.max(INCIDENT_HEADER_ROW + 3, 10);
  var values = sheet.getRange(1, 1, probeRows, lastCol).getValues();

  var headerRow = -1; // 1-based
  for (var r = 0; r < values.length; r++) {
    for (var c = 0; c < values[r].length; c++) {
      if (normKey_(values[r][c]) === 'เลขตัวถัง') { headerRow = r + 1; break; }
    }
    if (headerRow > 0) break;
  }

  var heads;
  if (headerRow < 0) {
    /* ยังไม่มีหัวตาราง — เขียนให้ก่อน ไม่งั้นข้อมูลจะไปอยู่ผิดคอลัมน์ */
    headerRow = INCIDENT_HEADER_ROW;
    var labels = INCIDENT_FIELDS.map(function (f) { return f.label; });
    sheet.getRange(headerRow, 1, 1, labels.length).setValues([labels])
      .setFontWeight('bold').setBackground('#e8eefb');
    heads = labels.map(normKey_);
  } else {
    heads = values[headerRow - 1].map(normKey_);
  }

  var map = {};
  INCIDENT_FIELDS.forEach(function (f) {
    var keys = f.match.map(normKey_);
    for (var i = 0; i < heads.length; i++) {
      for (var k = 0; k < keys.length; k++) {
        if (heads[i] === keys[k]) { map[f.key] = i; return; }
      }
    }
    for (var j = 0; j < heads.length; j++) {
      for (var ki = 0; ki < keys.length; ki++) {
        if (heads[j].indexOf(keys[ki]) === 0) { map[f.key] = j; return; }
      }
    }
  });

  return { headerRow: headerRow, map: map };
}


/* =======================================================================
 * DATA PIPELINE
 * ==================================================================== */

function loadData() {
  var started = new Date().getTime();

  var payload;
  try {
    payload = buildPayload_();
  } catch (err) {
    payload = {
      meta: {
        incidentSheetName: INCIDENT_SHEET,
        summarySheetName: SUMMARY_SHEET,
        year: null, targetPct: null,
        builtAt: Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss'),
        builtAtMs: new Date().getTime(), elapsedMs: 0, cached: false, cacheAgeSec: 0
      },
      months: [], year: null, incidents: [], typeStats: [],
      locationStats: [], skuStats: [], alloc: null, aging: null, pick: null, stockCtrl: null, warnings: [],
      error: 'อ่านข้อมูลไม่สำเร็จ: ' + (err && err.message ? err.message : String(err))
    };
  }

  payload.meta.elapsedMs = new Date().getTime() - started;
  payload.meta.cached = false;
  payload.meta.cacheAgeSec = 0;

  if (!payload.error) writePayloadCache_(payload);
  return payload;
}

/**
 * เขียน payload ลงแคช — บีบอัด gzip แล้วแบ่งเป็นก้อน (ขีดจำกัด 100KB ต่อคีย์)
 * แคชพังไม่ทำให้หน้าเว็บพัง: ทุกข้อผิดพลาดถูกกลืนไว้
 */
function writePayloadCache_(payload) {
  if (!PAYLOAD_CACHE_SEC) return;
  try {
    var json = JSON.stringify(payload);
    var b64 = Utilities.base64Encode(Utilities.gzip(Utilities.newBlob(json, 'application/json')).getBytes());
    var map = {}, n = 0;
    for (var i = 0; i < b64.length; i += PAYLOAD_CACHE_CHUNK) {
      map[PAYLOAD_CACHE_KEY + '_' + n] = b64.substring(i, i + PAYLOAD_CACHE_CHUNK);
      n++;
    }
    map[PAYLOAD_CACHE_KEY] = String(n);
    CacheService.getScriptCache().putAll(map, PAYLOAD_CACHE_SEC);
  } catch (err) {
    /* ข้อมูลใหญ่เกินแคช หรือบริการแคชไม่พร้อม — ใช้การอ่านสดตามปกติ */
  }
}

/** อ่าน payload จากแคช — คืน null ถ้าไม่มี/ไม่ครบ/อ่านไม่ได้ */
function readPayloadCache_() {
  if (!PAYLOAD_CACHE_SEC) return null;
  try {
    var cache = CacheService.getScriptCache();
    var n = parseInt(cache.get(PAYLOAD_CACHE_KEY), 10);
    if (!(n > 0)) return null;
    var keys = [];
    for (var i = 0; i < n; i++) keys.push(PAYLOAD_CACHE_KEY + '_' + i);
    var got = cache.getAll(keys);
    var b64 = '';
    for (var j = 0; j < n; j++) {
      if (!got[keys[j]]) return null;
      b64 += got[keys[j]];
    }
    var blob = Utilities.newBlob(Utilities.base64Decode(b64), 'application/x-gzip');
    var payload = JSON.parse(Utilities.ungzip(blob).getDataAsString());
    payload.meta.cached = true;
    payload.meta.cacheAgeSec = payload.meta.builtAtMs
      ? Math.max(0, Math.round((new Date().getTime() - payload.meta.builtAtMs) / 1000)) : 0;
    payload.meta.elapsedMs = 0;
    return payload;
  } catch (err) {
    return null;
  }
}

/** เปิดไฟล์และแท็บทั้งสอง */
function openSheets_() {
  var ss = null;
  try {
    ss = SpreadsheetApp.getActiveSpreadsheet();
  } catch (err) {
    ss = null;
  }
  if (!ss) {
    var id = PropertiesService.getScriptProperties().getProperty('KPI_WH_SS_ID');
    if (!id) {
      throw new Error('ไม่พบไฟล์ Google Sheets — กรุณาผูกสคริปต์กับไฟล์ที่มีแท็บ "' +
        INCIDENT_SHEET + '" และ "' + SUMMARY_SHEET + '" ' +
        'หรือตั้งค่า Script Property "KPI_WH_SS_ID"');
    }
    ss = SpreadsheetApp.openById(id);
  }

  var inc = ss.getSheetByName(INCIDENT_SHEET);
  var sum = ss.getSheetByName(SUMMARY_SHEET);
  var missing = [];
  if (!inc) missing.push('"' + INCIDENT_SHEET + '"');
  if (!sum) missing.push('"' + SUMMARY_SHEET + '"');

  if (missing.length) {
    var names = ss.getSheets().map(function (s) { return s.getName(); });
    throw new Error('ไม่พบแท็บ ' + missing.join(' และ ') +
      ' — แท็บที่มีอยู่: ' + names.join(', ') +
      ' (ถ้ายังไม่มี ให้รันฟังก์ชัน setupSheetsRun() เพื่อสร้างโครงสร้าง)');
  }

  return { ss: ss, inc: inc, sum: sum };
}


/* =======================================================================
 * BUILD PAYLOAD
 * ==================================================================== */

function buildPayload_() {
  var tMain = new Date().getTime();
  var sh = openSheets_();
  var warnings = [];
  var now = new Date();

  /* ---- 1. อ่านทั้งสองชีต ---- */
  var incLastRow = Math.min(sh.inc.getLastRow(), MAX_SCAN_ROW);
  var incLastCol = Math.max(1, Math.min(sh.inc.getLastColumn(),
    INCIDENT_FIELDS.length + 4));
  var incRange = sh.inc.getRange(1, 1, Math.max(1, incLastRow), incLastCol);
  var incValues = incRange.getValues();
  var incDisplay = incRange.getDisplayValues();

  var sumLastRow = Math.min(Math.max(sh.sum.getLastRow(), SUMMARY_HEADER_ROW),
    SUMMARY_DATA_ROW + MONTHS_PER_YEAR + 4);
  var sumLastCol = Math.max(2, Math.min(sh.sum.getLastColumn(), SUMMARY_FIELDS.length + 2));
  var sumRange = sh.sum.getRange(1, 1, Math.max(1, sumLastRow), sumLastCol);
  var sumValues = sumRange.getValues();
  var sumDisplay = sumRange.getDisplayValues();

  /* ---- 2. ค่าตั้งจากชีททะเบียนเหตุ (ปี + เป้าหมาย) ---- */
  var cfg = readConfig_(incValues, incDisplay, warnings);
  var year = cfg.year;
  var target = cfg.targetPct;

  /* เป้าหมายที่ "ใช้ประเมินสถานะได้" = เป็นตัวเลขและไม่ติดลบ
     ค่า 0 ใช้ได้ (นโยบายไม่ยอมให้เสียหายแม้ 1 ชิ้น) — ความเสียหายใด ๆ จะเป็น "ไม่ผ่าน"
     ค่าที่อ่านไม่ได้หรือว่าง = ยังไม่ได้ตั้งเป้าหมายจริง */
  var targetUsable = (typeof target === 'number' && isFinite(target) && target >= 0);
  var targetRaw = (function () {
    var row = INCIDENT_META_ROW_TARGET - 1;
    if (incValues && incValues[row]) return incValues[row][1];
    return null;
  })();
  var targetIsNumber = (typeof targetRaw === 'number' && isFinite(targetRaw));

  /* ---- 3. ทะเบียนเหตุ ---- */
  var inc = readIncidents_(incValues, incDisplay, year, warnings);

  /* ---- 4. สรุปรายเดือนจากชีทสรุป ---- */
  var months = readSummary_(sumValues, sumDisplay, year, warnings);

  /* ---- 5. คำนวณซ้ำจากทะเบียนเหตุ เพื่อเทียบกับผลรวมในชีต ---- */
  var damageByMonth = {};
  inc.rows.forEach(function (r) {
    if (!r.date.ok || !r.date.month) return;
    // กรองเฉพาะปีรายงาน — ไม่เช่นนั้นเหตุของปีอื่นจะถูกนับรวมผิดเดือน
    if (year !== null && r.date.y !== null && r.date.y !== year) return;
    damageByMonth[r.date.month] = (damageByMonth[r.date.month] || 0) + r.qty;
  });

  /* ---- 6. KPI + สถานะ + ธงเตือนรายเดือน ---- */
  var totalDamageSheet = 0, totalDamageCalc = 0;
  // เฉลี่ยสต็อกนับเฉพาะเดือนที่สต็อก > 0 (เทียบเท่า AVERAGEIF(range,">0"))
  // เดือนที่สต็อกติดลบ ศูนย์ หรือยังไม่ได้กรอก จะไม่ถูกนับในตัวหาร
  var stockPosSum = 0, stockPosCount = 0, stockAnyCount = 0;
  var monthsWithDamage = 0, pendingMonths = 0, flaggedMonths = 0;

  months.forEach(function (m) {
    // ผลรวมจากทะเบียนเหตุ (คำนวณซ้ำ)
    m.damageCalc = damageByMonth[m.month] || 0;
    if (m.damage === null) m.damage = 0;

    m.flags = [];
    m.flagText = '';

    // ผลรวมในชีตอาจเป็น 0 เพราะสูตร SUMIFS ไม่นับวันที่ที่เป็นข้อความ
    if (m.damage !== m.damageCalc) {
      m.flags.push('DAMAGE_MISMATCH');
    }
    m.damageDiffers = m.damage !== m.damageCalc;

    // KPI = เสียหายรวม / สต็อกสิ้นเดือน × 100
    m.kpi = (m.stock === null || m.stock === 0)
      ? null
      : (m.damage / m.stock * 100);
    m.target = target;

    // ---- กติกาสถานะ ----
    if (m.stock === null) {
      m.status = ST_PENDING;
      m.statusReason = 'ยังไม่ได้กรอกยอดสต็อกสิ้นเดือน';
      pendingMonths++;
    } else if (m.stock === 0) {
      m.status = ST_PENDING;
      m.statusReason = 'ยอดสต็อกสิ้นเดือนเป็น 0 จึงคำนวณ KPI ไม่ได้';
      m.flags.push('ZERO_STOCK');
    } else if (!targetUsable) {
      m.status = ST_NOTARGET;
      m.statusReason = 'ยังไม่ได้ตั้งเป้าหมาย KPI ที่ ' + (cfg.targetCell || 'B4') +
        ' — ใส่ค่าตัวเลขตั้งแต่ 0 ขึ้นไป (0 = ไม่ยอมให้เสียหายแม้ 1 ชิ้น) เพื่อประเมินสถานะ';
    } else if (Math.abs(m.kpi) <= Math.abs(target)) {
      m.status = ST_PASS;
      m.statusReason = '|KPI| = ' + fmtPct(Math.abs(m.kpi), 4) + '% ไม่เกินเป้าหมาย ' +
        fmtPct(Math.abs(target), 3) + '%';
    } else {
      m.status = ST_FAIL;
      m.statusReason = '|KPI| = ' + fmtPct(Math.abs(m.kpi), 4) + '% สูงกว่าเป้าหมาย ' +
        fmtPct(Math.abs(target), 3) + '%';
    }
    m.isPass = m.status === ST_PASS;

    // ---- ธงเตือนคุณภาพข้อมูล (แยกจากสถานะ) ----
    if (m.stock !== null && m.stock < 0) {
      m.flags.push('NEGATIVE_STOCK');
      m.flagNote = 'ยอดสต็อกสิ้นเดือนเป็นค่าลบ ' + nfText_(m.stock) + ' ชิ้น ซึ่งไม่เป็นไปได้ในทางปฏิบัติ';
    }
    if (m.flags.length) {
      m.flagText = FLAG_LABEL;
      flaggedMonths++;
    } else {
      m.flagNote = '';
    }

    totalDamageSheet += m.damage;
    totalDamageCalc += m.damageCalc;
    if (m.damage > 0) monthsWithDamage++;
    if (m.stock !== null) {
      stockAnyCount++;
      if (m.stock > 0) {
        stockPosSum += m.stock;
        stockPosCount++;
      }
    }
  });

  /* ---- 7. สรุปทั้งปี ---- */
  var avgStockPositive = stockPosCount > 0 ? (stockPosSum / stockPosCount) : null;
  var yearKpi = (avgStockPositive && avgStockPositive > 0)
    ? (totalDamageSheet / avgStockPositive * 100) : null;

  var yearObj = {
    totalDamage: totalDamageSheet,
    totalDamageCalc: totalDamageCalc,
    avgStockPositive: avgStockPositive,
    avgStockBasis: 'เฉลี่ยเฉพาะ ' + stockPosCount + ' เดือนที่สต็อกสิ้นเดือน > 0' +
      (stockAnyCount > stockPosCount
        ? ' (ตัดออก ' + (stockAnyCount - stockPosCount) + ' เดือนที่สต็อกไม่เป็นบวก)'
        : ''),
    monthsPositiveStock: stockPosCount,
    monthsStockEntered: stockAnyCount,
    kpi: yearKpi,
    monthsWithDamage: monthsWithDamage,
    monthsCounted: stockPosCount,
    monthsPending: pendingMonths,
    monthsFlagged: flaggedMonths,
    targetUsable: targetUsable,
    status: null,
    statusReason: '',
    isPass: false
  };

  if (yearKpi === null) {
    yearObj.status = ST_PENDING;
    yearObj.statusReason = stockAnyCount > 0
      ? 'ยังไม่มีเดือนที่สต็อกสิ้นเดือนมากกว่า 0 จึงคำนวณ KPI ทั้งปีไม่ได้'
      : 'ยังไม่ได้กรอกยอดสต็อกสิ้นเดือน';
  } else if (!targetUsable) {
    yearObj.status = ST_NOTARGET;
    yearObj.statusReason = 'ยังไม่ได้ตั้งเป้าหมาย KPI ที่ ' + (cfg.targetCell || 'B4') +
      ' — KPI ทั้งปี = ' + fmtPct(Math.abs(yearKpi), 4) + '% แต่ยังเทียบกับเป้าหมายไม่ได้';
  } else if (Math.abs(yearKpi) <= Math.abs(target)) {
    yearObj.status = ST_PASS;
    yearObj.statusReason = 'KPI ทั้งปี = ' + fmtPct(Math.abs(yearKpi), 4) + '% ไม่เกินเป้าหมาย ' +
      fmtPct(Math.abs(target), 3) + '%';
  } else {
    yearObj.status = ST_FAIL;
    yearObj.statusReason = 'KPI ทั้งปี = ' + fmtPct(Math.abs(yearKpi), 4) + '% สูงกว่าเป้าหมาย ' +
      fmtPct(Math.abs(target), 3) + '%';
  }
  yearObj.isPass = yearObj.status === ST_PASS;
  yearObj.flagged = flaggedMonths > 0;
  yearObj.flagText = flaggedMonths > 0 ? FLAG_LABEL : '';

  /* ---- 8. สถิติจากทะเบียนเหตุ ---- */
  var typeStats = tally_(inc.rows, 'type');
  var skuStats = tally_(inc.rows, 'sku');
  var locationStats = tally_(inc.rows, 'location');

  /* ---- 9. คำเตือนคุณภาพข้อมูล ---- */
  crossCheck_(months, inc, typeStats, yearObj, target, warnings);

  var msMain = new Date().getTime() - tMain;

  /* ---- 9b. ข้อ 2: DAT การจัดสินค้า (ถ้าไม่มีแท็บก็ยังคืนผลข้อ 1 ได้ปกติ) ---- */
  var tL = new Date().getTime();
  var allocRes = readAlloc_(sh.ss, now, warnings);
  var alloc = aggregateAlloc_(allocRes, year, now, warnings);
  var msAlloc = new Date().getTime() - tL;

  /* ---- 9c. ข้อ 4: KPI งานซ่อม จากไฟล์บันทึกรายการรถรอซ่อม (เปิดไม่ได้ = ok=false ไม่ทำให้แอปพัง) ---- */
  var tA = new Date().getTime();
  var agingRes = readAging_(sh.ss, now, warnings);
  var msAging = new Date().getTime() - tA;
  var aging = aggregateAging_(agingRes, year, now, warnings);

  /* ---- 9c-2. ข้อ 3: KPI ส่งเบิกสินค้า จากไฟล์สถานะการส่งเบิกสินค้า (เปิดไม่ได้ = ok=false) ---- */
  var tP = new Date().getTime();
  var pick = readPick_(now, warnings);
  var msPick = new Date().getTime() - tP;

  /* ---- 9d. ข้อ 5: KPI Stock Control (แท็บไม่มี = ok=false ไม่ทำให้แอปพัง) ---- */
  var tS = new Date().getTime();
  var stockCtrlRes = readStockCtrl_(sh.ss, now, warnings);
  var stockCtrl = aggregateStockCtrl_(stockCtrlRes, year, now, warnings);
  var msStock = new Date().getTime() - tS;

  /* ---- 10. Meta ---- */
  var meta = {
    incidentSheetName: INCIDENT_SHEET,
    summarySheetName: SUMMARY_SHEET,
    allocSheetName: ALLOC_SHEET,
    agingSheetName: REPAIR_SHEET,
    pickSheetName: PICK_SHEET,
    allocSheetUrl: (function () {
      try { return PropertiesService.getScriptProperties().getProperty('ALLOC_SHEET_URL') || ALLOC_SHEET_URL; }
      catch (err) { return ALLOC_SHEET_URL; }
    })(),
    timingsMs: { kpi1: msMain, kpi2: msAlloc, kpi3: msPick, kpi4: msAging, kpi5: msStock },
    refetchAfterSec: REFETCH_AFTER_SEC,
    stockCtrlSheetName: STOCKCTRL_SHEET,
    spreadsheetName: sh.ss.getName(),
    sheetUrl: sh.ss.getUrl(),
    year: year,
    yearSource: cfg.yearSource,
    targetPct: target,
    targetUsable: targetUsable,
    targetIsNumber: targetIsNumber,
    targetCell: INCIDENT_SHEET + '!B' + INCIDENT_META_ROW_TARGET,
    yearCell: INCIDENT_SHEET + '!B' + INCIDENT_META_ROW_YEAR,
    monthHeaderRow: SUMMARY_HEADER_ROW,
    incidentHeaderRow: inc.headerRow > 0 ? inc.headerRow + 1 : INCIDENT_HEADER_ROW,
    incidentHeaderMap: inc.headerMap,
    monthCount: months.length,
    incidentCount: inc.rows.length,
    thaiMonthFormat: TH_MONTH_FORMAT,
    todayIso: Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM-dd'),
    builtAt: Utilities.formatDate(now, 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss'),
    builtAtMs: now.getTime()
  };

  return {
    meta: meta,
    months: months,
    year: yearObj,
    incidents: inc.rows,
    typeStats: typeStats,
    skuStats: skuStats,
    locationStats: locationStats,
    alloc: alloc,
    aging: aging,
    pick: pick,
    stockCtrl: stockCtrl,
    warnings: warnings
  };
}


/* =======================================================================
 * READERS
 * ==================================================================== */

/** อ่านปีรายงาน + เป้าหมาย KPI จากชีททะเบียนเหตุ (แถว 3-4) */
function readConfig_(values, display, warnings) {
  var out = { year: null, targetPct: null, yearSource: '' };

  // เซลล์ตายตัวก่อน — เร็วและแน่นอนที่สุด
  var yRow = INCIDENT_META_ROW_YEAR - 1;
  var tRow = INCIDENT_META_ROW_TARGET - 1;

  if (values[yRow]) {
    var y = parseNum_(values[yRow][1], display[yRow] && display[yRow][1]);
    if (y !== null) { out.year = Math.round(y); out.yearSource = INCIDENT_SHEET + '!B' + INCIDENT_META_ROW_YEAR; }
  }
  if (values[tRow]) {
    out.targetPct = parseNum_(values[tRow][1], display[tRow] && display[tRow][1]);
  }

  // สำรอง: ไล่หาป้าย "ปีรายงาน" / "เป้าหมาย" หากเซลล์ตายตัวว่าง
  if (out.year === null || out.targetPct === null) {
    var max = Math.min(values.length, INCIDENT_HEADER_ROW);
    for (var r = 0; r < max; r++) {
      var a = normText_(values[r][0]);
      if (out.year === null && a.indexOf('ปีรายงาน') >= 0) {
        var y2 = parseNum_(values[r][1], display[r] && display[r][1]);
        if (y2 !== null) {
          out.year = Math.round(y2);
          out.yearSource = INCIDENT_SHEET + '!A' + (r + 1);
        }
      }
      if (out.targetPct === null && a.indexOf('เป้าหมาย') >= 0) {
        out.targetPct = parseNum_(values[r][1], display[r] && display[r][1]);
      }
    }
  }

  if (out.targetPct === null) {
    warnings.push(warn_('NO_TARGET', 'error',
      'ไม่พบค่าเป้าหมาย KPI — กรอกที่เซลล์ ' + INCIDENT_SHEET + '!B' +
      INCIDENT_META_ROW_TARGET + ' หรือกดปุ่ม "แก้ไข" ที่ช่องเป้าหมายในหน้าเว็บ ' +
      '(รองรับทั้ง "0.000%" และตัวเลขเปอร์เซ็นต์ · ค่า 0 ใช้ได้)'));
  }
  if (out.year === null) {
    warnings.push(warn_('NO_YEAR', 'warn',
      'ไม่พบปีรายงาน — กรอกที่เซลล์ ' + INCIDENT_SHEET + '!B' + INCIDENT_META_ROW_YEAR));
  }
  return out;
}

/**
 * อ่านชีท "สรุป KPI เสียหาย" — 12 แถว
 * คอลัมน์ A เป็นวันที่จริง 1 ของเดือน (หรือข้อความชื่อเดือน — รองรับทั้งสองแบบ)
 */
function readSummary_(values, display, year, warnings) {
  var out = [];
  var headerIdx = SUMMARY_HEADER_ROW - 1;

  if (!values[headerIdx]) {
    warnings.push(warn_('NO_SUMMARY_HEADER', 'error',
      'ชีต "' + SUMMARY_SHEET + '" ว่างเปล่า — รันฟังก์ชัน setupSheetsRun() เพื่อสร้างโครงสร้าง'));
    return out;
  }

  // แผนที่คอลัมน์จากชื่อหัวตาราง
  var heads = values[headerIdx].map(normKey_);
  var col = {};
  SUMMARY_FIELDS.forEach(function (f) {
    var keys = f.match.map(normKey_);
    for (var i = 0; i < heads.length; i++) {
      for (var k = 0; k < keys.length; k++) {
        if (heads[i] === keys[k] || heads[i].indexOf(keys[k]) === 0) {
          col[f.key] = i; return;
        }
      }
    }
  });
  // ถ้าหัวตารางหาไม่เจอ ใช้ตำแหน่งมาตรฐาน A-F
  if (col.month === undefined) col.month = 0;
  if (col.stock === undefined) col.stock = 1;
  if (col.damage === undefined) col.damage = 2;
  if (col.kpi === undefined) col.kpi = 3;
  if (col.target === undefined) col.target = 4;
  if (col.status === undefined) col.status = 5;

  if (normKey_(values[headerIdx][col.month]) === '') {
    warnings.push(warn_('NO_SUMMARY_HEADER', 'error',
      'ไม่พบหัวคอลัมน์ "เดือน" ในแถว ' + SUMMARY_HEADER_ROW + ' ของชีต "' + SUMMARY_SHEET + '"'));
    return out;
  }

  var notFirstOfMonth = 0, textMonth = 0;

  for (var i = 0; i < MONTHS_PER_YEAR; i++) {
    var r = SUMMARY_DATA_ROW - 1 + i;
    if (!values[r]) break;

    var rawMonth = values[r][col.month];
    var mIdx = null, mYear = year, isRealDate = false;

    if (rawMonth instanceof Date) {
      mIdx = rawMonth.getMonth() + 1;
      mYear = rawMonth.getFullYear();
      isRealDate = true;
      if (rawMonth.getDate() !== 1) notFirstOfMonth++;
    } else {
      mIdx = monthIndex_(rawMonth);
      textMonth++;
      var lbl = normText_(rawMonth);
      var ym = lbl.match(/(20\d{2})/);
      if (ym) mYear = parseInt(ym[1], 10);
    }

    if (mIdx === null) {
      if (normText_(rawMonth) === '' && i > 0) break;   // ถึงท้ายตารางแล้ว
      continue;                                        // ข้ามแถวแปลกปลอม
    }

    out.push({
      month: mIdx,
      year: mYear,
      label: monthLabel_(mIdx, mYear),
      shortLabel: monthShort_(mIdx),
      isRealDate: isRealDate,
      stock: parseNum_(values[r][col.stock], display[r] && display[r][col.stock]),
      damage: parseNum_(values[r][col.damage], display[r] && display[r][col.damage]),
      kpiSheet: parseNum_(values[r][col.kpi], display[r] && display[r][col.kpi]),
      targetSheet: parseNum_(values[r][col.target], display[r] && display[r][col.target]),
      statusSheet: normText_(values[r][col.status]),
      damageCalc: 0,
      damageDiffers: false,
      kpi: null,
      target: null,
      status: null,
      statusReason: '',
      isPass: false,
      flags: [],
      flagText: '',
      flagNote: '',
      row: r + 1
    });
  }

  if (out.length !== MONTHS_PER_YEAR) {
    warnings.push(warn_('MONTH_COUNT', 'warn',
      'พบข้อมูลรายเดือน ' + out.length + ' เดือนในชีต "' + SUMMARY_SHEET +
      '" (คาดว่า ' + MONTHS_PER_YEAR + ' เดือน) — กราฟและค่าเฉลี่ยอาจไม่ครบถ้วน'));
  }
  if (textMonth) {
    warnings.push(warn_('MONTH_AS_TEXT', 'warn',
      'คอลัมน์ "เดือน" ในชีต "' + SUMMARY_SHEET + '" มี ' + textMonth +
      ' แถวที่เป็นข้อความ ไม่ใช่วันที่จริง — สูตร SUMIFS จะจับคู่ไม่ได้ ' +
      'ควรเป็นวันที่จริง 1 ของเดือน แล้วตั้งรูปแบบเซลล์เป็น ' + TH_MONTH_FORMAT, 'months'));
  }
  if (notFirstOfMonth) {
    warnings.push(warn_('MONTH_NOT_FIRST', 'warn',
      'คอลัมน์ "เดือน" มี ' + notFirstOfMonth + ' แถวที่ไม่ได้เป็นวันที่ 1 ของเดือน — ' +
      'SUMIFS ยังทำงานได้ แต่แนะนำให้ใช้วันที่ 1 เพื่อความชัดเจน', 'months'));
  }
  if (year !== null && out.length) {
    var wrongYear = out.filter(function (m) { return m.year !== year; });
    if (wrongYear.length) {
      warnings.push(warn_('YEAR_MISMATCH', 'error',
        'ปีในชีต "' + SUMMARY_SHEET + '" คือ ' + wrongYear[0].year +
        ' แต่ปีรายงานในชีต "' + INCIDENT_SHEET + '" คือ ' + year +
        ' — สูตร SUMIFS จะไม่จับคู่กับวันที่ในทะเบียนเหตุ ต้องรัน setupSheetsRun() ใหม่', 'months'));
    }
  }

  return out;
}

/** อ่านชีท "KPI เสียหาย WH" — หัวตารางแถว 6 ข้อมูลแถว 7+ */
function readIncidents_(values, display, year, warnings) {
  var res = { rows: [], headerRow: -1, headerMap: null };

  /* หาแถวหัวตาราง = แถวที่มี "เลขตัวถัง" */
  var headerRow = -1;
  for (var r = 0; r < Math.min(values.length, INCIDENT_HEADER_ROW + 5); r++) {
    for (var c = 0; c < values[r].length; c++) {
      if (normKey_(values[r][c]) === 'เลขตัวถัง') { headerRow = r; break; }
    }
    if (headerRow >= 0) break;
  }
  if (headerRow < 0) {
    warnings.push(warn_('NO_INCIDENT_HEADER', 'error',
      'ไม่พบหัวตารางทะเบียนเหตุสินค้าเสียหายในชีต "' + INCIDENT_SHEET +
      '" (คาดว่าหัวตารางแถว ' + INCIDENT_HEADER_ROW + ' มีคำว่า "เลขตัวถัง") ' +
      '— รันฟังก์ชัน setupSheetsRun() เพื่อสร้างโครงสร้าง'));
    return res;
  }
  res.headerRow = headerRow;

  /* แผนที่หัวคอลัมน์ → ตำแหน่ง */
  var heads = values[headerRow].map(normKey_);
  var map = {};
  INCIDENT_FIELDS.forEach(function (f) {
    var keys = f.match.map(normKey_);
    for (var i = 0; i < heads.length; i++) {
      for (var k = 0; k < keys.length; k++) {
        if (heads[i] === keys[k]) { map[f.key] = i; return; }
      }
    }
    if (map[f.key] !== undefined) return;
    for (var j = 0; j < heads.length; j++) {
      for (var ki = 0; ki < keys.length; ki++) {
        if (heads[j].indexOf(keys[ki]) === 0) { map[f.key] = j; return; }
      }
    }
  });

  // เติมคอลัมน์ที่หาไม่เจอให้ชี้ท้ายสุด
  var tail = heads.length;
  INCIDENT_FIELDS.forEach(function (f) {
    if (map[f.key] === undefined) map[f.key] = tail++;
  });
  res.headerMap = map;

  var causeCol = map.cause;
  var seq = 0;

  for (var r2 = headerRow + 1; r2 < values.length; r2++) {
    var date = parseDateTH_(values[r2][map.date], display[r2][map.date]);
    var container = cellStr_(values[r2][map.container]);
    var sku = cellStr_(values[r2][map.sku]);
    var product = cellStr_(values[r2][map.product]);
    var qty = parseNum_(values[r2][map.qty], display[r2][map.qty]);
    var location = cellStr_(values[r2][map.location]);
    var hCause = cellStr_(values[r2][causeCol]);

    var isBlank = !date.raw && !container && !sku && !product && qty === null;
    if (isBlank) continue;

    /* ประเภทความเสียหาย = ใช้ค่าจากคอลัมน์ "สาเหตุ" (H) ที่มีค่า
       คอลัมน์ G "ประเภทความเสียหาย" ไม่ถูกนำมาคำนวณใด ๆ */
    var type = hCause || 'ไม่ระบุ';
    var typeSource = hCause
      ? fieldLabel_('cause') + ' (คอลัมน์ ' + colName_(causeCol) + ')'
      : 'ไม่ได้กรอกคอลัมน์ "' + fieldLabel_('cause') + '"';

    seq++;
    res.rows.push({
      seq: seq,
      row: r2 + 1,
      date: date,
      container: container,
      sku: sku,
      product: product,
      qty: qty === null ? 0 : qty,
      location: location || 'ไม่ระบุ',
      damageType: cellStr_(values[r2][map.damageType]),
      type: type,
      typeSource: typeSource,
      cause: cellStr_(values[r2][map.cause]),
      fix: cellStr_(values[r2][map.fix]),
      owner: cellStr_(values[r2][map.owner]),
      status: cellStr_(values[r2][map.status]),
      note: cellStr_(values[r2][map.note])
    });
  }

  return res;
}


/* =======================================================================
 * CROSS CHECKS / WARNINGS
 * ==================================================================== */

function crossCheck_(months, inc, typeStats, yearObj, target, warnings) {

  /* W1: สต็อกติดลบ */
  var neg = months.filter(function (m) { return m.stock !== null && m.stock < 0; });
  if (neg.length) {
    warnings.push(warn_('NEGATIVE_STOCK', 'error',
      'ยอดสต็อกสิ้นเดือนเป็นค่าลบ ' + neg.length + ' เดือน (' +
      neg.map(function (m) { return m.label; }).join(', ') +
      ') — สต็อกคงค้างไม่ควรเป็นค่าลบ ค่านี้ทำให้ KPI ติดลบและสถานะ "ผ่าน" ง่ายเกินจริง ' +
      'แอปจึงแสดงธง "' + FLAG_LABEL + '" แยกจากสถานะ', 'months'));
  }

  /* W3: สต็อก = 0 */
  var zeroStock = months.filter(function (m) { return m.stock === 0; });
  if (zeroStock.length) {
    warnings.push(warn_('ZERO_STOCK', 'warn',
      'ยอดสต็อกสิ้นเดือนเป็น 0 ที่ ' + zeroStock.map(function (m) { return m.label; }).join(', ') +
      ' — คำนวณ KPI ไม่ได้ และไม่ถูกนับในค่าเฉลี่ย', 'months'));
  }

  /* W4: ผลรวมในชีตไม่ตรงกับที่คำนวณจากทะเบียนเหตุ */
  var mism = months.filter(function (m) { return m.damageDiffers; });
  if (mism.length) {
    warnings.push(warn_('DAMAGE_MISMATCH', 'error',
      'ยอด "เสียหายรวม (ชิ้น)" ในชีต "' + SUMMARY_SHEET + '" ไม่ตรงกับที่คำนวณจากชีท "' +
      INCIDENT_SHEET + '" ที่ ' + mism.length + ' เดือน: ' +
      mism.map(function (m) {
        return m.label + ' (ชีต ' + nfText_(m.damage) + ' / ทะเบียนเหตุ ' + nfText_(m.damageCalc) + ')';
      }).join('; ') +
      ' สาเหตุที่เป็นไปได้คือคอลัมน์ "' + fieldLabel_('date') + '" เก็บวันที่เป็นข้อความ ' +
      'ทำให้สูตร SUMIFS ไม่นับ หรือสูตรถูกแก้ไฟ', 'months'));
  }

  /* W5: สถานะในชีตไม่ตรงกับที่แอปคำนวณ */
  var statDiff = months.filter(function (m) {
    return m.statusSheet && m.status && m.statusSheet !== m.status;
  });
  if (statDiff.length) {
    warnings.push(warn_('STATUS_MISMATCH', 'warn',
      'คอลัมน์ "สถานะ" ในชีต "' + SUMMARY_SHEET + '" ไม่ตรงกับที่แอปคำนวณที่ ' +
      statDiff.length + ' เดือน: ' +
      statDiff.map(function (m) { return m.label + ' (ชีต "' + m.statusSheet + '")'; }).join('; '), 'months'));
  }

  /* W6: เดือนที่ยังไม่มีแถว */
  if (months.length > 0) {
    var missing = [];
    for (var mth = 1; mth <= MONTHS_PER_YEAR; mth++) {
      if (!months.some(function (m) { return m.month === mth; })) missing.push(mth);
    }
    if (missing.length) {
      warnings.push(warn_('MISSING_MONTHS', 'warn',
        'ไม่พบแถวของเดือน ' + missing.map(monthShort_).join(', ') +
        ' ในชีต "' + SUMMARY_SHEET + '"'));
    }
  }

  /* W7: วันที่กำกวม (วันและเดือนไม่เกิน 12 จึงตีความได้ 2 แบบ) */
  var ambiguous = inc.rows.filter(function (r) { return r.date.ambiguous; });
  if (ambiguous.length) {
    warnings.push(warn_('DATE_AMBIGUOUS', 'error',
      'วันที่ "' + ambiguous[0].date.raw + '" มีทั้งวันและเดือนไม่เกิน 12 จึงตีความได้ 2 แบบ ' +
      '(เช่น 10/7/2026 = 10 ก.ค. หรือ 7 ต.ค.) — แอปอ่านเป็น วัน/เดือน/ปี (D/M/Y) ' +
      'แต่สูตร SUMIFS ในชีตจะนับได้ก็ต่อเมื่อเซลล์เป็นวันที่จริง ' +
      'แนะนำให้จัดรูปแบบคอลัมน์ "' + fieldLabel_('date') + '" เป็นวันที่ แล้วกรอกใหม่ทั้งคอลัมน์', 'incidents'));
  }

  /* W8: วันที่ในทะเบียนเหตุอยู่คนละปีกับปีรายงาน */
  var wrongYear = inc.rows.filter(function (r) {
    return r.date.ok && yearObj && months.length && r.date.y !== months[0].year;
  });
  if (wrongYear.length) {
    var byYear = {};
    wrongYear.forEach(function (r) { byYear[r.date.y] = (byYear[r.date.y] || 0) + r.qty; });
    warnings.push(warn_('INCIDENT_YEAR_DIFF', 'warn',
      'ทะเบียนเหตุมีวันที่นอกปีรายงาน — ' + Object.keys(byYear).map(function (y) {
        return 'ปี ' + y + ' จำนวน ' + byYear[y] + ' ชิ้น';
      }).join(', ') + ' (ไม่ถูกนับในสรุปรายเดือน)', 'incidents'));
  }

  /* W9: ไม่มีวันที่ที่อ่านได้เลย */
  var badDate = inc.rows.filter(function (r) { return !r.date.ok; });
  if (badDate.length) {
    warnings.push(warn_('DATE_UNPARSED', 'error',
      'มี ' + badDate.length + ' แถวที่อ่านวันที่ไม่ได้ (แถวที่ ' +
      badDate.slice(0, 5).map(function (r) { return r.row; }).join(', ') +
      ') — แถวเหล่านี้จะไม่ถูกนับในสรุปรายเดือน', 'incidents'));
  }

  /* W11: ประเภทความเสียหายไม่ระบุ */
  var unspecified = typeStats.filter(function (t) { return t.key === 'ไม่ระบุ'; });
  if (unspecified.length) {
    warnings.push(warn_('NO_TYPE', 'info',
      'มี ' + unspecified[0].qty + ' ชิ้นที่ไม่ได้ระบุประเภทความเสียหาย'));
  }

  /* W12: ไม่มีทะเบียนเหตุเลย */
  if (!inc.rows.length) {
    warnings.push(warn_('NO_INCIDENTS', 'info',
      'ยังไม่มีรายการในทะเบียนเหตุสินค้าเสียหาย (หัวตารางอยู่แถว ' +
      (inc.headerRow + 1) + ' ของชีต "' + INCIDENT_SHEET + '")'));
  }

  /* W13: เดือนที่มีเหตุในทะเบียน แต่ไม่มีแถวสรุปรายเดือน */
  if (inc.rows.length && months.length) {
    var byMonth = {};
    inc.rows.forEach(function (r) {
      if (r.date.ok && r.date.month) byMonth[r.date.month] = (byMonth[r.date.month] || 0) + r.qty;
    });
    var orphan = Object.keys(byMonth).filter(function (k) {
      return !months.some(function (m) { return String(m.month) === String(k); });
    });
    if (orphan.length) {
      warnings.push(warn_('ORPHAN_MONTHS', 'warn',
        'ทะเบียนเหตุมียอดในเดือน ' +
        orphan.map(function (k) { return monthShort_(parseInt(k, 10)); }).join(', ') +
        ' ซึ่งไม่มีแถวในชีต "' + SUMMARY_SHEET + '" — ยอดนั้นจะไม่ถูกรวมใน KPI ทั้งปี', 'incidents'));
    }
  }
}


/* =======================================================================
 * AGGREGATION
 * ==================================================================== */

function tally_(rows, field) {
  var map = {}, order = [];
  rows.forEach(function (r) {
    var k = r[field];
    if (k === '' || k === null || k === undefined) k = 'ไม่ระบุ';
    if (map[k] === undefined) { map[k] = 0; order.push(k); }
    map[k] += r.qty;
  });
  return order.map(function (k) {
    return {
      key: k, qty: map[k],
      count: rows.filter(function (r) { return (r[field] || 'ไม่ระบุ') === k; }).length
    };
  }).sort(function (a, b) { return b.qty - a.qty; });
}


/* =======================================================================
 * PARSERS & HELPERS
 * ==================================================================== */

/** ตัดช่องว่างซ้ำ ตัด zero-width และ trim */
function normText_(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** คีย์เปรียบเทียบชื่อหัวคอลัมน์ — ตัดช่องว่างออกทั้งหมด */
function normKey_(v) {
  if (v === null || v === undefined) return '';
  return String(v)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, '');
}

/** เหตุผลข้อมูลอ่านเป็นตัวเลข */
function cellStr_(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Bangkok', 'dd/MM/yyyy');
  if (typeof v === 'number') {
    if (!isFinite(v)) return '';
    if (Math.abs(v) >= 1e15) return v.toFixed(0);
    return String(v);
  }
  return normText_(v);
}

/** แปลงเป็นตัวเลข รองรับ number / "-49,597" / "0.000%" / "(1,234)" / "2 905" */
function parseNum_(raw, rawDisplay) {
  if (typeof raw === 'number') return isFinite(raw) ? raw : null;
  var s = (rawDisplay !== undefined && rawDisplay !== null &&
           String(rawDisplay).trim() !== '')
    ? String(rawDisplay)
    : String(raw === null || raw === undefined ? '' : raw);
  return parseNumStr_(s);
}

function parseNumStr_(input) {
  var s = normText_(input);
  if (s === '' || s === '-') return null;

  var neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
  s = s.replace(/[,\s']/g, '')
       .replace(/[\u2212\u2013\u2014]/g, '-')
       .replace(/%/g, '')
       .replace(/[^0-9.\-+eE]/g, '');

  if (s === '' || s === '-' || s === '.') return null;
  var n = parseFloat(s);
  if (!isFinite(n)) return null;
  return neg ? -n : n;
}

/**
 * วันที่แบบไทย D/M/Y
 * คืน { ok, y, m, d, month, iso, raw, ambiguous, source }
 *  - เซลล์เป็น Date object → ใช้ค่าจริงจากชีต
 *  - ข้อความ "10/7/2026" → วัน=10 เดือน=7 (D/M/Y) พร้อม flag ambiguous
 *  - ข้อความ "2026-07-10" → ISO
 */
function parseDateTH_(raw, rawDisplay, order) {
  var out = { ok: false, y: null, m: null, d: null, month: null, iso: '',
              raw: normText_(raw), ambiguous: false, source: '' };
  if (raw === null || raw === undefined || normText_(raw) === '') return out;

  if (raw instanceof Date) {
    out.ok = true;
    out.y = raw.getFullYear();
    out.m = raw.getMonth() + 1;
    out.d = raw.getDate();
    out.month = out.m;
    out.iso = isoOf_(out.y, out.m, out.d);
    out.raw = Utilities.formatDate(raw, 'Asia/Bangkok', 'dd/MM/yyyy');
    out.source = 'date-object';
    return out;
  }

  var s = normText_(rawDisplay !== undefined && String(rawDisplay).trim() !== ''
    ? rawDisplay : raw);
  if (s === '') return out;

  /* ยอมให้มีเวลาต่อท้าย เช่น "10/10/2026 14:05" · "2026-10-10T07:00:00" (แก้ 17/11/2569 — เดิมอ่านไม่ออก
     ทำให้งานซ่อมที่ Completed At เป็นข้อความมีเวลา ถูกนับเป็น "ไม่มีวันที่จบ") */
  var iso = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[ ,T]+\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?\s*$/);
  if (iso) {
    out.ok = true;
    out.y = parseInt(iso[1], 10);
    out.m = parseInt(iso[2], 10);
    out.d = parseInt(iso[3], 10);
    out.month = out.m;
    out.iso = isoOf_(out.y, out.m, out.d);
    out.source = 'iso';
    return out;
  }

  var dmy = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2,4})(?:[ ,T]+\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?Z?)?\s*$/);
  if (dmy) {
    var a = parseInt(dmy[1], 10), b = parseInt(dmy[2], 10);
    var y = parseInt(dmy[3], 10);
    if (y < 100) y += (y > 69) ? 1900 : 2000;

    var day, mon;
    if (order === 'dmy') {
      /* ลำดับที่ผู้ใช้ยืนยันจากข้อมูลจริง — ไม่ตีความกลับ จึงไม่เกิด flag กำกวม */
      day = a; mon = b;
    } else if (order === 'mdy') {
      mon = a; day = b;
    } else if (a > 12) { day = a; mon = b; }
    else if (b > 12) { mon = a; day = b; }
    else { day = a; mon = b; out.ambiguous = true; }

    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      out.ok = true; out.d = day; out.m = mon; out.y = y; out.month = mon;
      out.iso = isoOf_(y, mon, day);
      out.source = 'thai-dmy';
      return out;
    }
  }

  out.source = 'unparsed';
  return out;
}

function isoOf_(y, m, d) {
  function p(n) { return (n < 10 ? '0' : '') + n; }
  return y + '-' + p(m) + '-' + p(d);
}

function monthIndex_(label) {
  var t = normText_(label);
  if (t === '') return null;
  for (var i = 0; i < TH_MONTHS.length; i++) {
    if (t.indexOf(TH_MONTHS[i].key) >= 0) return TH_MONTHS[i].m;
  }
  // ชื่อเดือนเต็มภาษาไทย
  var full = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
              'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  for (var j = 0; j < full.length; j++) {
    if (t.indexOf(full[j]) >= 0) return j + 1;
  }
  return null;
}

function monthShort_(m) {
  for (var i = 0; i < TH_MONTHS.length; i++) {
    if (TH_MONTHS[i].m === m) return TH_MONTHS[i].key;
  }
  return String(m);
}

function monthLabel_(m, year) {
  return monthShort_(m) + (year ? ' ' + year : '');
}

/** ชื่อที่แสดงของฟิลด์ตามสเปก */
function fieldLabel_(key) {
  for (var i = 0; i < INCIDENT_FIELDS.length; i++) {
    if (INCIDENT_FIELDS[i].key === key) return INCIDENT_FIELDS[i].label;
  }
  return key;
}

/** ชื่อคอลัมน์ A..Z */
function colName_(i) {
  var s = '';
  i = i + 1;
  while (i > 0) {
    var rem = (i - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

/** เติมจุดคั่นหลักพัน */
function nfText_(n) {
  if (n === null || n === undefined || !isFinite(n)) return '—';
  var neg = n < 0;
  var s = String(Math.round(Math.abs(n) * 100) / 100);
  var parts = s.split('.');
  parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (neg ? '-' : '') + parts.join('.');
}

function fmtPct(n, digits) {
  if (n === null || n === undefined || !isFinite(n)) return '—';
  var d = (digits === undefined) ? 3 : digits;
  return (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d);
}

function warn_(code, level, message, scope) {
  return { code: code, level: level, message: message, scope: scope || 'all' };
}


/* =======================================================================
 * ข้อ 2 — DAT การจัดสินค้า
 * อ่านชีตดิบที่ import จาก CSV แล้วสรุปเป็น 6 ตาราง
 * ==================================================================== */

/**
 * อ่านชีตข้อมูลการจัดสินค้าแบบไม่ทำให้ข้อ 1 พัง
 * ถ้าไม่มีแท็บ/อ่านไม่ได้ จะคืน res.ok = false พร้อมคำอธิบาย
 */
function readAlloc_(ss, now, warnings) {
  var res = {
    ok: false, reason: '', sheetName: ALLOC_SHEET, headerRow: -1, headerMap: null,
    rows: [], totalRowsRead: 0, badDateRows: 0, dateOrder: ALLOC_DATE_ORDER
  };

  var sh = null;
  try { sh = ss.getSheetByName(ALLOC_SHEET); } catch (err) { sh = null; }
  if (!sh) {
    res.reason = 'ยังไม่มีแท็บ "' + ALLOC_SHEET + '" ในไฟล์นี้ — ' +
      'ให้ import ไฟล์ "ข้อมูลการจัดสินค้า.csv" เข้าเป็นแท็บชื่อนั้น ' +
      '(หัวตารางแถว 1, ข้อมูลเริ่มแถว 2) ข้อ 1 ยังทำงานต่อได้ตามปกติ';
    warnings.push(warn_('ALLOC_SHEET_MISSING', 'info', res.reason, 'alloc'));
    return res;
  }

  var lastRow, lastCol;
  try {
    lastRow = sh.getLastRow();
    lastCol = sh.getLastColumn();
  } catch (err) {
    res.reason = 'อ่านแท็บ "' + ALLOC_SHEET + '" ไม่สำเร็จ: ' + (err && err.message ? err.message : String(err));
    warnings.push(warn_('ALLOC_SHEET_MISSING', 'error', res.reason, 'alloc'));
    return res;
  }

  if (lastRow < 2) {
    res.reason = 'แท็บ "' + ALLOC_SHEET + '" ยังไม่มีข้อมูล (มีแต่หัวตารางหรือว่างเปล่า)';
    warnings.push(warn_('ALLOC_SHEET_EMPTY', 'info', res.reason, 'alloc'));
    return res;
  }
  lastRow = Math.min(lastRow, ALLOC_SCAN_ROW);

  /* ---- 1) อ่านหัวตารางเพื่อหาตำแหน่งคอลัมน์ ---- */
  var headVals;
  try {
    headVals = sh.getRange(1, 1, 1, Math.max(1, lastCol)).getValues()[0];
  } catch (err) {
    res.reason = 'อ่านหัวตารางของ "' + ALLOC_SHEET + '" ไม่สำเร็จ: ' + (err && err.message ? err.message : String(err));
    warnings.push(warn_('ALLOC_SHEET_MISSING', 'error', res.reason, 'alloc'));
    return res;
  }

  var heads = headVals.map(normKey_);
  var map = {};
  ALLOC_FIELDS.forEach(function (f) {
    var keys = f.match.map(normKey_);
    for (var i = 0; i < heads.length; i++) {
      for (var k = 0; k < keys.length; k++) {
        if (heads[i] === keys[k]) { map[f.key] = i; return; }
      }
    }
  });

  var missingKeys = ['channel', 'date', 'dat', 'status'].filter(function (k) { return map[k] === undefined; });
  if (missingKeys.length) {
    var missLabels = missingKeys.map(function (k) {
      for (var i = 0; i < ALLOC_FIELDS.length; i++) if (ALLOC_FIELDS[i].key === k) return ALLOC_FIELDS[i].label;
      return k;
    });
    res.reason = 'หัวตารางใน "' + ALLOC_SHEET + '" ขาดคอลัมน์ ' + missLabels.join(', ') +
      ' — พบหัวตารางเป็น: ' + headVals.filter(function (h) { return normText_(h) !== ''; }).join(' | ');
    warnings.push(warn_('ALLOC_BAD_HEADER', 'error', res.reason, 'alloc'));
    return res;
  }
  res.headerMap = map;
  res.headerRow = 0;

  /* ---- 2) ตรวจลำดับวัน/เดือน/ปีจากข้อมูลจริงก่อนอ่านทั้งไฟล์ ---- */
  var order = ALLOC_DATE_ORDER;
  var sampleLimit = Math.min(lastRow, 200);
  var orderProbe = detectAllocDateOrder_(sh, map.date, 1, 2, sampleLimit);
  if (orderProbe.detected) {
    order = orderProbe.detected;
    res.dateOrder = order;
  }
  if (order !== ALLOC_DATE_ORDER) {
    warnings.push(warn_('ALLOC_DATE_ORDER', 'error',
      'ไฟล์ "' + ALLOC_SHEET + '" ดูเหมือนใช้ลำดับวันที่แบบ "' + order.toUpperCase() +
      '" แต่แอปตั้งค่าไว้เป็น "' + ALLOC_DATE_ORDER.toUpperCase() +
      '" — แอปอ่านตามลำดับที่ตรวจพบ แต่ควรตรวจสอบว่าเดือนในรายงานถูกต้อง', 'alloc'));
  }

  /* ---- 3) อ่านข้อมูลเป็นก้อน ๆ เฉพาะช่วงคอลัมน์ที่ต้องใช้ ---- */
  var needed = ALLOC_FIELDS.map(function (f) { return map[f.key]; })
    .filter(function (i) { return i !== undefined; });
  var c0 = Math.max(0, Math.min.apply(null, needed));
  var c1 = Math.min(lastCol - 1, Math.max.apply(null, needed));
  var span = c1 - c0 + 1;

  var rows = [];
  var badDate = 0;
  for (var start = 2; start <= lastRow; start += ALLOC_CHUNK) {
    var n = Math.min(ALLOC_CHUNK, lastRow - start + 1);
    var vals;
    try {
      vals = sh.getRange(start, c0 + 1, n, span).getValues();
    } catch (err) {
      warnings.push(warn_('ALLOC_READ_FAIL', 'error',
        'อ่านข้อมูลแถว ' + start + '–' + (start + n - 1) + ' ของ "' + ALLOC_SHEET +
        '" ไม่สำเร็จ: ' + (err && err.message ? err.message : String(err)) +
        ' — ตารางข้อ 2 อาจแสดงไม่ครบ', 'alloc'));
      break;
    }

    for (var r = 0; r < vals.length; r++) {
      var line = vals[r];
      var ch = normText_(line[map.channel - c0]);
      var stTxt = normText_(line[map.status - c0]);
      var datRaw = line[map.dat - c0];
      var dateRaw = line[map.date - c0];
      var causeRaw = line[map.cause - c0];

      /* ข้ามแถวว่างทั้งหมด */
      if (ch === '' && stTxt === '' && normText_(dateRaw) === '' && normText_(causeRaw) === '') continue;

      var d = parseDateTH_(dateRaw, dateRaw, order);
      if (!d.ok) { badDate++; continue; }

      rows.push({
        row: start + r,
        order: normText_(line[map.order - c0]),
        channel: ch,
        date: d,
        dat: parseNum_(datRaw, datRaw),
        status: stTxt.toUpperCase(),
        cause: normText_(causeRaw)
      });
    }
  }

  res.ok = true;
  res.rows = rows;
  res.totalRowsRead = rows.length;
  res.badDateRows = badDate;
  res.firstDataRow = 2;

  if (badDate) {
    warnings.push(warn_('ALLOC_BAD_ROW', 'error',
      'มี ' + badDate + ' แถวใน "' + ALLOC_SHEET + '" ที่อ่านคอลัมน์ "Posting Date" ไม่ได้ ' +
      '— แถวเหล่านี้ไม่ถูกนับในตารางข้อ 2', 'alloc'));
  }
  if (!rows.length) {
    warnings.push(warn_('ALLOC_NO_ROWS', 'warn',
      'อ่านแท็บ "' + ALLOC_SHEET + '" แล้วไม่ได้แถวข้อมูลที่มีวันที่ถูกต้องเลย', 'alloc'));
  }

  return res;
}

/**
 * เดาลำดับวัน/เดือน/ปีจากข้อมูลจริง
 * ถ้าช่องแรกมีค่า > 12 เป็นจำนวนมาก → ช่องแรกคือ "วัน" (dmy)
 * ถ้าช่องสองมีค่า > 12 → ช่องสองคือ "วัน" (mdy)
 * ถ้าเซลล์เป็น Date จริงอยู่แล้ว ลำดับไม่มีผล จึงไม่ต้องเดา
 */
function detectAllocDateOrder_(sh, col, rowStart, rowEnd, maxRows) {
  var out = { detected: null, firstGt12: 0, secondGt12: 0, samples: 0, textCells: 0, dateCells: 0 };
  var end = Math.min(rowEnd, (rowStart - 1) + (maxRows || 200));
  if (end < rowStart) return out;
  var vals;
  try {
    vals = sh.getRange(rowStart, col + 1, end - rowStart + 1, 1).getValues();
  } catch (err) { return out; }

  for (var i = 0; i < vals.length; i++) {
    var v = vals[i][0];
    if (v instanceof Date) { out.dateCells++; continue; }
    if (v === null || v === undefined || v === '') continue;
    var parts = String(v).trim().split(/[-\/.]/);
    if (parts.length !== 3) continue;
    var a = parseNum_(parts[0], parts[0]);
    var b = parseNum_(parts[1], parts[1]);
    if (a === null || b === null) continue;
    out.textCells++;
    if (a === b) continue;                 // เช่น 5/5 บอกลำดับไม่ได้
    out.samples++;
    if (a > 12 && a <= 31 && b >= 1 && b <= 12) out.firstGt12++;
    else if (b > 12 && b <= 31 && a >= 1 && a <= 12) out.secondGt12++;
  }

  /* เซลล์เป็นวันที่จริงทั้งหมด = ไม่ต้องเดา */
  if (out.textCells === 0) return out;

  if (out.firstGt12 > 0 && out.secondGt12 === 0) out.detected = 'dmy';
  else if (out.secondGt12 > 0 && out.firstGt12 === 0) out.detected = 'mdy';
  else if (out.firstGt12 > 0) out.detected = 'dmy';
  else if (out.secondGt12 > 0) out.detected = 'mdy';
  else if (out.samples > 20) {
    /* ไม่มีตัวไหนเกิน 12 เลย — เดาจากค่าเฉลี่ย (วันเฉลี่ยสูงกว่าเดือน) */
    out.detected = 'dmy';
  }
  return out;
}

/**
 * สรุปเป็น 6 ตาราง
 * กติกาตรึง: ผลรวมทุกช่องทางในเดือนเดียวกันต้องเท่ากับ "รวม" ของเดือนนั้นเสมอ
 * และผลรวมทุกสาเหตุต้องเท่ากับ "รวม" ของเดือนนั้นเสมอ
 */
/** เป้าหมาย KPI ข้อ 2 (%) จาก Script Property — ไม่มี/เสีย = ค่าเริ่มต้น */
function allocTarget_() {
  var t = null;
  try {
    t = parseNum_(PropertiesService.getScriptProperties().getProperty('ALLOC_KPI_TARGET'), null);
  } catch (err) { t = null; }
  return (t !== null && isFinite(t) && t >= 0 && t <= 100) ? t : ALLOC_DEFAULT_TARGET;
}

function aggregateAlloc_(res, year, now, warnings) {
  var out = {
    ok: false, year: year, sheetName: ALLOC_SHEET,
    datThreshold: ALLOC_DAT_MIN, dateOrder: res.dateOrder || ALLOC_DATE_ORDER,
    headerRow: res.headerRow, headerMap: res.headerMap, firstDataRow: res.firstDataRow,
    channels: ALLOC_CHANNELS.slice(), causeList: [],
    months: [], causeRank: { FG: [] },
    byChannelCause: { FG: {} },
    lateCount: 0, onTimeCount: 0, rowCount: 0, yearRowCount: 0, target: allocTarget_(),
    lateByStatus: { FG: 0 },
    availableYears: [], stats: { FG: null },
    unknownChannels: []
  };
  if (!res.ok) return out;

  /* Status ที่ไม่ใช่ FG/SP = คอลัมน์เลื่อน (เช่น วางข้อมูลที่ไม่มีคอลัมน์ Status → เลขที่เอกสาร PSS-… ตกมาอยู่ช่อง Status)
     แถวพวกนี้ถูกตัดทิ้งเงียบ ๆ ทำให้เดือนนั้นยอดหาย → ต้องเตือนให้เห็น (พบจริง 13/11/2569: 613 แถว ต.ค.–พ.ย.) */
  var badSt = res.rows.filter(function (r) { return r.status !== 'FG' && r.status !== 'SP'; });
  if (badSt.length) {
    var sample = badSt.slice(0, 3).map(function (r) { return 'แถว ' + r.row + ' = "' + r.status + '"'; }).join(', ');
    warnings.push(warn_('ALLOC_BAD_STATUS', 'error',
      'มี ' + badSt.length + ' แถวในแท็บ "' + ALLOC_SHEET + '" ที่คอลัมน์ Status ไม่ใช่ FG/SP (' + sample +
      ') — น่าจะวางข้อมูลแล้วคอลัมน์เลื่อน แถวเหล่านี้ไม่ถูกนับในข้อ 2 · แถว ' + badSt[0].row + '–' + badSt[badSt.length - 1].row, 'alloc'));
  }

  /* ตัดสถานะอื่น (SP) ออกตั้งแต่ต้น — ยอดรวม/สาเหตุ/ช่องทาง/ค่าเฉลี่ยทั้งหมดเป็น FG ล้วน */
  var all = res.rows.filter(function (r) { return ALLOC_STATUSES.indexOf(r.status) >= 0; });
  out.rowCount = all.length;

  /* ปีที่มีข้อมูลจริง */
  var yr = {};
  all.forEach(function (r) { if (r.date.y) yr[r.date.y] = true; });
  out.availableYears = Object.keys(yr).map(Number).sort(function (a, b) { return a - b; });

  if (year === null || year === undefined) {
    if (!out.availableYears.length) return out;
    year = out.availableYears[out.availableYears.length - 1];
    out.year = year;
  }

  var rows = all.filter(function (r) { return r.date.y === year; });
  /* ตัวหารของ % งานช้า = FG ของปีรายงานเท่านั้น (rowCount นับทุกปี) */
  out.yearRowCount = rows.length;
  if (!rows.length) {
    warnings.push(warn_('ALLOC_NO_ROWS_FOR_YEAR', 'warn',
      'ไม่มีข้อมูลปี ' + year + ' ในแท็บ "' + ALLOC_SHEET + '" (ปีที่มีข้อมูล: ' +
      (out.availableYears.length ? out.availableYears.join(', ') : 'ไม่มีเลย') +
      ') — ปรับ "ปีรายงาน" ในชีต "' + INCIDENT_SHEET + '" แถว ' + INCIDENT_META_ROW_YEAR +
      ' ให้ตรงกับปีที่ต้องการ', 'alloc'));
    return out;
  }

  /* ---- ช่องทางที่ไม่อยู่ในรายการ → คอลัมน์ "อื่นๆ" ---- */
  var known = {};
  ALLOC_CHANNELS.forEach(function (c) { known[c.toLowerCase()] = true; });
  var unknownCount = {};
  rows.forEach(function (r) {
    var c = r.channel;
    if (c === '' || known[c.toLowerCase()]) return;
    unknownCount[c] = (unknownCount[c] || 0) + 1;
  });
  out.unknownChannels = Object.keys(unknownCount).sort(function (a, b) { return unknownCount[b] - unknownCount[a]; });
  if (out.unknownChannels.length) {
    out.channels = ALLOC_CHANNELS.concat([ALLOC_OTHER_CHANNEL]);
    warnings.push(warn_('ALLOC_UNKNOWN_CHANNEL', 'info',
      'พบช่องทางที่ไม่ได้อยู่ในรายการหลัก: ' +
      out.unknownChannels.map(function (c) { return c + ' (' + unknownCount[c] + ' แถว)'; }).join(', ') +
      ' — รวมไว้ในคอลัมน์ "' + ALLOC_OTHER_CHANNEL + '" เพื่อให้ยอดรวมตรงกัน', 'alloc'));
  }

  function bucketOf(channel) {
    if (channel === '') return ALLOC_OTHER_CHANNEL;
    return known[channel.toLowerCase()] ? channel : ALLOC_OTHER_CHANNEL;
  }

  /* ---- แยกช้า/ไม่ช้า ---- */
  var late = rows.filter(function (r) {
    return r.dat !== null && isFinite(r.dat) && r.dat > ALLOC_DAT_MIN;
  });
  var onTime = rows.filter(function (r) {
    return !(r.dat !== null && isFinite(r.dat) && r.dat > ALLOC_DAT_MIN);
  });
  out.lateCount = late.length;
  out.onTimeCount = onTime.length;

  var lateNoCause = onTime.filter(function (r) { return r.cause === ALLOC_ONTIME_CAUSE; }).length;
  var lateNoCause2 = late.filter(function (r) { return r.cause === ALLOC_ONTIME_CAUSE; }).length;
  if (lateNoCause2) {
    warnings.push(warn_('ALLOC_CAUSE_MISMATCH', 'warn',
      'มี ' + lateNoCause2 + ' แถวที่ DAT > ' + ALLOC_DAT_MIN +
      ' แต่สาเหตุยังเป็น "' + ALLOC_ONTIME_CAUSE + '" — ตรวจสอบกติกาในไฟล์ต้นทาง', 'alloc'));
  }
  if (onTime.length - lateNoCause > 0) {
    var odd = onTime.length - lateNoCause;
    warnings.push(warn_('ALLOC_CAUSE_MISMATCH', 'info',
      'มี ' + odd + ' แถวที่ DAT <= ' + ALLOC_DAT_MIN +
      ' แต่สาเหตุไม่ใช่ "' + ALLOC_ONTIME_CAUSE + '" — ไม่ถูกนับในตาราง DAT > ' + ALLOC_DAT_MIN, 'alloc'));
  }

  ALLOC_STATUSES.forEach(function (st) { out.lateByStatus[st] = 0; });
  late.forEach(function (r) {
    var st = ALLOC_STATUSES.indexOf(r.status) >= 0 ? r.status : null;
    if (st && out.lateByStatus[st] !== undefined) out.lateByStatus[st]++;
  });

  /* ---- รายการสาเหตุที่มีจริง (เรียงตามยอดรวม) ---- */
  var causeTotal = {};
  late.forEach(function (r) {
    var c = r.cause === '' ? 'ไม่ระบุ' : r.cause;
    causeTotal[c] = (causeTotal[c] || 0) + 1;
  });
  out.causeList = Object.keys(causeTotal).sort(function (a, b) {
    if (causeTotal[b] !== causeTotal[a]) return causeTotal[b] - causeTotal[a];
    return a.localeCompare(b, 'th');
  });

  /* ---- เดือน: รวมทุกเดือนที่มีข้อมูล (ไม่ใช่เฉพาะเดือนที่มีงานช้า) ---- */
  var curY = now.getFullYear(), curM = now.getMonth() + 1;
  var monthAll = {}, monthDay = {};

  rows.forEach(function (r) {
    var m = r.date.m;
    if (!m) return;
    monthAll[m] = (monthAll[m] || 0) + 1;
    if (!monthDay[m] || r.date.d > monthDay[m]) monthDay[m] = r.date.d;
  });

  var monthKeys = Object.keys(monthAll).map(Number).sort(function (a, b) { return a - b; });

  var cellsBy = {}, causeBy = {}, datStatBy = {}, crossBy = {};

  ALLOC_STATUSES.forEach(function (st) {
    cellsBy[st] = {};      // month -> bucket -> count
    causeBy[st] = {};      // month -> cause -> count
    datStatBy[st] = {};    // month -> {sum,max}
    crossBy[st] = {};      // month -> channel -> cause -> count
  });

  late.forEach(function (r) {
    var st = r.status, m = r.date.m;
    if (ALLOC_STATUSES.indexOf(st) < 0 || !m) return;
    var b = bucketOf(r.channel);
    var c = r.cause === '' ? 'ไม่ระบุ' : r.cause;

    if (!cellsBy[st][m]) cellsBy[st][m] = {};
    cellsBy[st][m][b] = (cellsBy[st][m][b] || 0) + 1;

    if (!causeBy[st][m]) causeBy[st][m] = {};
    causeBy[st][m][c] = (causeBy[st][m][c] || 0) + 1;

    if (!datStatBy[st][m]) datStatBy[st][m] = { sum: 0, max: 0, n: 0 };
    datStatBy[st][m].sum += r.dat;
    datStatBy[st][m].n++;
    if (r.dat > datStatBy[st][m].max) datStatBy[st][m].max = r.dat;

    /* ตารางช่องทาง × สาเหตุ: สะสมทั้งรายเดือน (กราฟแนวโน้ม) และรายปี (ตาราง) */
    if (!crossBy[st][m]) crossBy[st][m] = {};
    if (!crossBy[st][m][b]) crossBy[st][m][b] = {};
    crossBy[st][m][b][c] = (crossBy[st][m][b][c] || 0) + 1;
  });

  out.months = monthKeys.map(function (m) {
    var daysInMonth = new Date(year, m, 0).getDate();
    var maxDay = monthDay[m] || 0;
    var isCurrentOrFuture = (year > curY) || (year === curY && m >= curM);
    var partial = isCurrentOrFuture && maxDay > 0 && maxDay < daysInMonth;

    var mo = {
      month: m,
      label: monthLabel_(m, year),
      short: monthShort_(m),
      totalRows: monthAll[m] || 0,
      maxDay: maxDay,
      daysInMonth: daysInMonth,
      partial: partial,
      partialNote: partial ? ('มีข้อมูลถึงวันที่ ' + maxDay + ' จาก ' + daysInMonth + ' วัน') : ''
    };

    ALLOC_STATUSES.forEach(function (st) {
      var cells = {}, total = 0;
      out.channels.forEach(function (ch) {
        var v = (cellsBy[st][m] && cellsBy[st][m][ch]) || 0;
        cells[ch] = v;
        total += v;
      });
      var causes = {}, cTotal = 0;
      out.causeList.forEach(function (cs) {
        var v = (causeBy[st][m] && causeBy[st][m][cs]) || 0;
        causes[cs] = v;
        cTotal += v;
      });
      var ds = datStatBy[st][m] || { sum: 0, max: 0, n: 0 };
      /* ช่องทาง × สาเหตุ ของเดือนนี้ (ใช้กับกราฟแนวโน้มรายช่องทาง) */
      var channelCauses = {};
      out.channels.forEach(function (ch) {
        var row = {};
        out.causeList.forEach(function (cs) {
          row[cs] = (crossBy[st][m] && crossBy[st][m][ch] && crossBy[st][m][ch][cs]) || 0;
        });
        channelCauses[ch] = row;
      });
      mo[st] = {
        cells: cells, total: total,
        causes: causes, causeTotal: cTotal,
        channelCauses: channelCauses,
        datAvg: ds.n ? ds.sum / ds.n : null,
        datMax: ds.n ? ds.max : 0
      };
    });

    return mo;
  });

  /* ---- ตารางช่องทาง × สาเหตุ (รายปี) — ใช้กับตาราง FG ---- */
  out.byChannelCause = { FG: {} };
  ALLOC_STATUSES.forEach(function (st) {
    var map = {};
    out.channels.forEach(function (ch) {
      var row = {};
      out.causeList.forEach(function (cs) {
        var s = 0;
        Object.keys(crossBy[st]).forEach(function (m) {
          s += (crossBy[st][m][ch] && crossBy[st][m][ch][cs]) || 0;
        });
        row[cs] = s;
      });
      map[ch] = row;
    });
    out.byChannelCause[st] = map;
  });

  /* ---- เตือนเดือนที่ข้อมูลไม่ครบ ---- */
  var partialMonths = out.months.filter(function (m) { return m.partial; });
  if (partialMonths.length) {
    warnings.push(warn_('ALLOC_PARTIAL_MONTH', 'info',
      'เดือน ' + partialMonths.map(function (m) { return m.label + ' (' + m.partialNote + ')'; }).join(', ') +
      ' ยังไม่ครบเดือน — ไม่ถูกนำไปคิดค่าเฉลี่ยต่อเดือน ' +
      'เพื่อไม่ให้ต่ำกว่าความจริง', 'alloc'));
  }

  /* ---- ตารางอันดับสาเหตุ ---- */
  ALLOC_STATUSES.forEach(function (st) {
    var m = {}, cnt = {}, dsum = {}, dmax = {};
    late.forEach(function (r) {
      if (r.status !== st) return;
      var c = r.cause === '' ? 'ไม่ระบุ' : r.cause;
      cnt[c] = (cnt[c] || 0) + 1;
      dsum[c] = (dsum[c] || 0) + r.dat;
      if (dmax[c] === undefined || r.dat > dmax[c]) dmax[c] = r.dat;
    });
    var grand = 0;
    Object.keys(cnt).forEach(function (c) { grand += cnt[c]; });
    out.causeRank[st] = Object.keys(cnt).map(function (c) {
      return {
        cause: c, count: cnt[c],
        pct: grand ? (cnt[c] / grand) * 100 : null,
        datAvg: cnt[c] ? dsum[c] / cnt[c] : null,
        datMax: dmax[c] === undefined ? 0 : dmax[c],
        months: (function () {
          var set = {};
          late.forEach(function (r) {
            if (r.status === st && (r.cause || 'ไม่ระบุ') === c) set[r.date.m] = true;
          });
          return Object.keys(set).length;
        })()
      };
    }).sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      return a.cause.localeCompare(b.cause, 'th');
    });
  });

  /* ---- สถิติสรุปสำหรับการ์ด ---- */
  var complete = out.months.filter(function (m) { return !m.partial; });
  ALLOC_STATUSES.forEach(function (st) {
    var withData = out.months.filter(function (m) { return m[st].total > 0; });
    var compWithData = complete.filter(function (m) { return m[st].total > 0; });
    var compSum = compWithData.reduce(function (s, m) { return s + m[st].total; }, 0);

    var topChannel = null;
    var chSum = {};
    out.channels.forEach(function (c) { chSum[c] = 0; });
    out.months.forEach(function (m) { out.channels.forEach(function (c) { chSum[c] += m[st].cells[c]; }); });
    Object.keys(chSum).sort(function (a, b) { return chSum[b] - chSum[a]; }).forEach(function (c) {
      if (!topChannel && chSum[c] > 0) topChannel = { channel: c, count: chSum[c] };
    });

    var topCause = out.causeRank[st][0] || null;

    out.stats[st] = {
      late: out.lateByStatus[st] || 0,
      lateComplete: compSum,
      monthsCounted: compWithData.length,
      monthsWithLate: withData.length,
      completeMonths: complete.length,
      avgPerCompleteMonth: compWithData.length ? compSum / compWithData.length : null,
      topChannel: topChannel,
      topCause: topCause ? { cause: topCause.cause, count: topCause.count, pct: topCause.pct } : null
    };
  });

  out.ok = true;
  return out;
}

/* =======================================================================
 * SETUP — สร้าง/จัดโครงสร้างชีตทั้งสอง (ต้องเรียกด้วยมือ)
 * ==================================================================== */

/**
 * ขั้นตอนที่ 1 — ตรวจสอบและรายงานว่าจะเขียนอะไรลงไหน (ยังไม่เขียนจริง)
 * เปิดจาก Apps Script แล้วอ่านผลใน Execution log
 */
function setupSheets() {
  requireOwner_();
  var report = setupSheets_(false);
  Logger.log(report);
  return report;
}

/**
 * ขั้นตอนที่ 2 — เขียนจริง (สร้างชีท หัวตาราง และสูตร)
 * เรียกฟังก์ชันนี้เมื่อพร้อม แล้วกด Authorize ในครั้งแรก
 */
function setupSheetsRun() {
  requireOwner_();
  var report = setupSheets_(true);
  Logger.log(report);
  try {
    SpreadsheetApp.getUi().alert('จัดโครงสร้างชีตสำเร็จ',
      report, SpreadsheetApp.getUi().ButtonSet.OK);
  } catch (e) {
    // ไม่มี UI (ตอนรันแบบ headless) — ดู Execution log แทน
  }
  return report;
}

/**
 * ตั้งรูปแบบตัวเลขแบบไม่ให้ทั้งกระบวนการล้ม
 * Google Sheets จะโยน exception ถ้าคอลัมน์นั้นถูกกำหนด "ประเภทคอลัมน์" (column type)
 * ไว้ — รูปแบบตัวเลขเป็นเพียงการแสดงผล จึงข้ามไปแล้วบันทึกเตือนไว้ใน report แทน
 * (ค่าที่เขียนลงไปแล้วก่อนหน้านี้ยังอยู่ครบ)
 */
function tryNumFmt_(range, fmt, lines, label) {
  try {
    range.setNumberFormat(fmt);
    return true;
  } catch (e) {
    var msg = (e && e.message) ? e.message : String(e);
    if (lines) {
      var head = '  ⚠ ตั้งรูปแบบตัวเลขไม่ได้' + (label ? ' (' + label + ')' : '') + ': ';
      // เตือนซ้ำเฉพาะครั้งแรก (ลูป 12 เดือนจะได้ไม่ท่วม log)
      var dup = lines.some(function (l) { return String(l).indexOf(head) === 0; });
      if (dup) return false;
      lines.push(head + msg);
      lines.push('    คอลัมน์นี้อาจถูกกำหนด "ประเภทคอลัมน์" ไว้ — ไปที่ชีท → เลือกคอลัมน์ → ' +
        'ลบประเภทคอลัมน์ (Formats → Column type) แล้วรัน setupSheetsRun() อีกครั้ง');
      lines.push('    (ค่าข้อมูลและสูตรยังถูกเขียนครบแล้ว — ข้ามแค่รูปแบบตัวเลข)');
    }
    return false;
  }
}

/* =======================================================================
 * ข้อ 4 — KPI งานซ่อม (อ่านจากไฟล์ "บันทึกรายการรถรอซ่อม" แท็บ DATA)
 * กติกา:
 *  - 1 แถว = 1 คัน (แถวที่มี ID, Item No. หรือ Serial No. อย่างใดอย่างหนึ่ง)
 *  - เซิร์ฟเวอร์ส่งเฉพาะข้อมูลดิบรายคัน — หน้าเว็บนับวันทำการและสรุปการ์ด/กราฟเอง
 *    เพื่อให้ตัวกรองช่วงวันที่/สถานะคำนวณทุกการ์ดใหม่ได้ทันที (ดู repairStats ใน Index.html)
 *  - วันทำการ: เริ่มนับวันถัดจาก Date in · ไม่นับเสาร์-อาทิตย์และวันหยุดใน REPAIR_HOLIDAYS
 *    งานโอนเข้าคลังแล้วนับถึง Completed At · งานที่ยังไม่ปิดนับถึงวันนี้
 *  - KPI: เฉพาะงานที่โอนเข้าคลังแล้วและมี Completed At · ≤ REPAIR_KPI_DAYS วันทำการ = ผ่าน
 * ==================================================================== */

/** วันที่ "วันนี้" ตามเขตเวลาไทย (ตัวเดียวกับ meta.todayIso) */
function agingTodayIso_(now) {
  return Utilities.formatDate(now || new Date(), 'Asia/Bangkok', 'yyyy-MM-dd');
}

/** เป้าหมาย KPI ข้อ 4 (%) จาก Script Property — ไม่มี/เสีย = ค่าเริ่มต้น */
function repairTarget_() {
  var t = null;
  try {
    t = parseNum_(PropertiesService.getScriptProperties().getProperty('REPAIR_KPI_TARGET'), null);
  } catch (err) { t = null; }
  return (t !== null && isFinite(t) && t >= 0 && t <= 100) ? t : REPAIR_DEFAULT_TARGET;
}

/** เปิดไฟล์บันทึกรายการรถรอซ่อม (ID จาก Script Property ก่อน แล้วค่อยค่าคงที่) */
function repairSpreadsheet_() {
  var id = '';
  try { id = PropertiesService.getScriptProperties().getProperty('REPAIR_SS_ID') || ''; } catch (err) { id = ''; }
  return SpreadsheetApp.openById(id || REPAIR_SS_ID);
}

/**
 * อ่านแท็บ DATA — คืน ok=false พร้อมคำอธิบายถ้าเปิดไม่ได้ (ข้ออื่นทำงานต่อได้)
 */
function readAging_(ss, now, warnings) {
  var res = {
    ok: false, reason: '', source: 'บันทึกรายการรถรอซ่อม', sheetName: REPAIR_SHEET,
    sourceUrl: '', target: repairTarget_(),
    kpiDays: REPAIR_KPI_DAYS, nearDays: REPAIR_NEAR_DAYS, doneStatus: REPAIR_DONE_STATUS,
    holidays: repairHolidays_(),
    rows: [], rowCount: 0, badRowCount: 0, todayIso: agingTodayIso_(now)
  };

  var book = null, sheet = null;
  try {
    book = repairSpreadsheet_();
    sheet = book.getSheetByName(REPAIR_SHEET);
    res.source = book.getName();
    res.sourceUrl = book.getUrl();
  } catch (err) {
    res.reason = 'เปิดไฟล์ "บันทึกรายการรถรอซ่อม" ไม่ได้: ' +
      (err && err.message ? err.message : String(err)) +
      ' — ตรวจสอบว่าเจ้าของสคริปต์มีสิทธิ์เปิดไฟล์ และ REPAIR_SS_ID ถูกต้อง';
    warnings.push(warn_('REPAIR_SOURCE_MISSING', 'error', res.reason, 'aging'));
    return res;
  }
  if (!sheet) {
    res.reason = 'ไม่พบแท็บ "' + REPAIR_SHEET + '" ในไฟล์ "' + res.source + '"';
    warnings.push(warn_('REPAIR_SOURCE_MISSING', 'error', res.reason, 'aging'));
    return res;
  }

  var lastRow = Math.min(sheet.getLastRow(), REPAIR_SCAN_ROW);
  var lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) {
    res.ok = true;
    res.reason = 'แท็บ "' + REPAIR_SHEET + '" ยังไม่มีข้อมูล';
    return res;
  }

  var rng = sheet.getRange(1, 1, lastRow, lastCol);
  var values = rng.getValues();
  var display = rng.getDisplayValues();

  /* หาตำแหน่งคอลัมน์จากชื่อหัว (หัวที่มีบรรทัดใหม่ เช่น "ผลการตรวจสอบ\n(Inspection result)" ใช้คำแรก) */
  var head = values[0].map(function (h) { return normText_(String(h).split('\n')[0]); });
  var col = {};
  var missing = [];
  Object.keys(REPAIR_COLS).forEach(function (k) {
    var idx = head.indexOf(REPAIR_COLS[k]);
    if (idx < 0) {
      idx = -1;
      head.forEach(function (h, i) { if (idx < 0 && h.indexOf(REPAIR_COLS[k]) === 0) idx = i; });
    }
    col[k] = idx;
    if (idx < 0 && ['received', 'repairStatus'].indexOf(k) >= 0) missing.push(REPAIR_COLS[k]);
  });
  if (col.id < 0 && col.itemNo < 0 && col.serial < 0) missing.push('ID / Item No. / Serial No.');
  if (missing.length) {
    res.reason = 'หัวตารางแท็บ "' + REPAIR_SHEET + '" ไม่มีคอลัมน์ ' + missing.join(', ');
    warnings.push(warn_('REPAIR_HEADER_MISMATCH', 'error', res.reason, 'aging'));
    return res;
  }

  function txt(v, k) { return col[k] < 0 ? '' : normText_(v[col[k]]); }

  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var v = values[i], d = display[i];
    var id = txt(v, 'id');
    var itemNo = txt(v, 'itemNo');
    var serial = txt(v, 'serial');
    if (!id && !itemNo && !serial) continue;

    var received = parseDateTH_(v[col.received], d[col.received], 'dmy');
    var closed = col.closed < 0 ? parseDateTH_('', '', 'dmy') : parseDateTH_(v[col.closed], d[col.closed], 'dmy');
    if (received.ok) received.label = monthLabel_(received.m, received.y);
    var repairStatus = txt(v, 'repairStatus');
    var qty = col.qty < 0 ? null : parseNum_(v[col.qty], d[col.qty]);
    /* ปิดงาน = สถานะ "โอนย้ายเข้าคลัง..." เท่านั้น ("ซ่อมจบแล้ว รอรับเข้าคลัง" ยังนับว่ากำลังดำเนินการ) */
    var isClosed = repairStatus.indexOf(REPAIR_DONE_STATUS) === 0;

    var rec = {
      row: i + 1,
      id: id,
      itemNo: itemNo,
      product: txt(v, 'product'),
      serial: serial,
      qty: (qty === null || !isFinite(qty)) ? 1 : qty,
      ticket: txt(v, 'ticket'),
      from: txt(v, 'from'),
      symptom: txt(v, 'symptom') || txt(v, 'inspect'),
      action: txt(v, 'action'),
      tech: txt(v, 'tech'),
      repairStatus: repairStatus,
      pdStatus: txt(v, 'pdStatus'),
      received: received,
      closed: closed,
      open: !isClosed
    };
    if (!received.ok) res.badRowCount++;
    rows.push(rec);
  }

  if (res.badRowCount) {
    warnings.push(warn_('REPAIR_BAD_DATE', 'warn',
      'มี ' + res.badRowCount + ' แถวในแท็บ "' + REPAIR_SHEET + '" ที่อ่าน Date in ไม่ได้ — นับวันทำการและแนวโน้มรายเดือนไม่ได้',
      'aging'));
  }

  res.rows = rows;
  res.rowCount = rows.length;
  res.ok = true;
  return res;
}

/** วันหยุดที่ไม่นับเป็นวันทำการ — Script Property "REPAIR_HOLIDAYS" = "2026-12-31,2027-01-01" */
function repairHolidays_() {
  var raw = '';
  try { raw = PropertiesService.getScriptProperties().getProperty('REPAIR_HOLIDAYS') || ''; } catch (err) { raw = ''; }
  return raw.split(/[,\s]+/).filter(function (s) { return /^\d{4}-\d{2}-\d{2}$/.test(s); });
}

/** ปีรายงานของข้อ 4 (การสรุปทั้งหมดทำที่หน้าเว็บ เพื่อให้ตัวกรองคำนวณใหม่ได้) */
function aggregateAging_(res, year) {
  if (!res || !res.ok) return res;
  var yr = (year === null || year === undefined) ? null : Math.round(year);
  if (yr === null) {
    (res.rows || []).forEach(function (r) {
      if (r.received.ok && (yr === null || r.received.y > yr)) yr = r.received.y;
    });
  }
  res.year = yr;
  return res;
}

/** ตั้งเป้าหมาย KPI ข้อ 4 (%) — เก็บใน Script Property ไม่แตะไฟล์ต้นทาง */
function saveAgingConfig_(target) {
  var t = parseNum_(target, null);
  if (t === null || !isFinite(t)) throw new Error('เป้าหมาย KPI ต้องเป็นตัวเลข');
  if (t < 0 || t > 100) throw new Error('เป้าหมาย KPI ต้องอยู่ระหว่าง 0–100%');
  PropertiesService.getScriptProperties().setProperty('REPAIR_KPI_TARGET', String(t));
  return loadData();
}

/* =======================================================================
 * ข้อ 3 — KPI ส่งเบิกสินค้า (ไม่มีสินค้า / ส่งพ่นสี)
 * ==================================================================== */

function pickProp_(key) {
  try { return PropertiesService.getScriptProperties().getProperty(key) || ''; } catch (err) { return ''; }
}

function pickTarget_() {
  var t = parseNum_(pickProp_('PICK_KPI_TARGET'), null);
  return (t !== null && isFinite(t) && t >= 0 && t <= 100) ? t : PICK_DEFAULT_TARGET;
}

function pickStart_() {
  var s = pickProp_('PICK_START');
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : PICK_START;
}

/**
 * แปลงข้อความวันที่ของชีตส่งเบิก เช่น "25/7/2569", "24/7/2569 16:38:13", "24/7/2569, 15:58:59"
 * ปี พ.ศ. (> 2400) แปลงเป็น ค.ศ. · รองรับ yyyy-MM-dd ด้วย
 */
function parsePickDate_(raw) {
  var s = normText_(raw);
  var out = { ok: false, y: null, m: null, d: null, iso: '', text: s };
  if (!s) return out;
  var y, m, d, t;
  if ((t = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) { y = +t[1]; m = +t[2]; d = +t[3]; }
  else if ((t = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/))) { d = +t[1]; m = +t[2]; y = +t[3]; }
  else return out;
  if (y > 2400) y -= 543;
  if (m < 1 || m > 12 || d < 1 || d > 31) return out;
  out.ok = true; out.y = y; out.m = m; out.d = d; out.iso = isoOf_(y, m, d);
  var tm = s.match(/(\d{1,2}:\d{2})(?::\d{2})?\s*$/);
  out.time = tm ? tm[1] : '';
  return out;
}

/** อ่านแท็บส่งเบิกสินค้า — ส่งเฉพาะแถวที่เข้าเกณฑ์ KPI ข้อ 3 (ไฟล์ต้นทางหลายหมื่นแถว) */
function readPick_(now, warnings) {
  var res = {
    ok: false, reason: '', source: 'สถานะการส่งเบิกสินค้า', sheetName: PICK_SHEET, sourceUrl: '',
    target: pickTarget_(), nostockDays: PICK_NOSTOCK_DAYS, paintDays: PICK_PAINT_DAYS,
    startIso: pickStart_(), holidays: repairHolidays_(), todayIso: agingTodayIso_(now),
    rows: [], base: {}, baseTotal: 0, scanned: 0, excluded: { fz: 0, before: 0, noRound: 0, noRoundAll: 0 }
  };

  var book, sheet;
  try {
    var id = pickProp_('PICK_SS_ID') || PICK_SS_ID;
    book = SpreadsheetApp.openById(id);
    sheet = book.getSheetByName(PICK_SHEET);
    res.source = book.getName();
    res.sourceUrl = book.getUrl();
  } catch (err) {
    res.reason = 'เปิดไฟล์ "สถานะการส่งเบิกสินค้า" ไม่ได้: ' + (err && err.message ? err.message : String(err)) +
      ' — ตรวจสอบว่าเจ้าของสคริปต์มีสิทธิ์เปิดไฟล์ และ PICK_SS_ID ถูกต้อง';
    warnings.push(warn_('PICK_SOURCE_MISSING', 'error', res.reason, 'pick'));
    return res;
  }
  if (!sheet) {
    res.reason = 'ไม่พบแท็บ "' + PICK_SHEET + '" ในไฟล์ "' + res.source + '"';
    warnings.push(warn_('PICK_SOURCE_MISSING', 'error', res.reason, 'pick'));
    return res;
  }

  var lastRow = sheet.getLastRow(), lastCol = sheet.getLastColumn();
  if (lastRow < 2) { res.ok = true; res.reason = 'แท็บ "' + PICK_SHEET + '" ยังไม่มีข้อมูล'; return res; }

  /* หาคอลัมน์จากชื่อหัว: ตรงทั้งคำก่อน (กัน "สถานะ" ไปชน "สถานะรวม") แล้วค่อยขึ้นต้นด้วย */
  var head = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0].map(normText_);
  var col = {}, missing = [];
  Object.keys(PICK_COLS).forEach(function (k) {
    var name = PICK_COLS[k], idx = head.indexOf(name);
    if (idx < 0) head.forEach(function (h, i) { if (idx < 0 && h.indexOf(name) === 0) idx = i; });
    col[k] = idx;
    if (idx < 0 && ['ticket', 'round', 'status', 'sku1', 'packAt', 'reason'].indexOf(k) >= 0) missing.push(name);
  });
  if (missing.length) {
    res.reason = 'หัวตารางแท็บ "' + PICK_SHEET + '" ไม่มีคอลัมน์ ' + missing.join(', ');
    warnings.push(warn_('PICK_HEADER_MISMATCH', 'error', res.reason, 'pick'));
    return res;
  }

  /* อ่านครั้งเดียวเป็นก้อน ตั้งแต่คอลัมน์แรกถึงคอลัมน์สุดท้ายที่ใช้ (A:U) — เรียก API ครั้งเดียวเร็วกว่าอ่านทีละคอลัมน์
     ใช้ getValues (ไม่ต้องจัดรูปแบบทุกเซลล์) แล้วแปลง Date เป็นข้อความเองใน cell() */
  var n = lastRow - 1, maxCol = 0;
  Object.keys(col).forEach(function (k) { if (col[k] + 1 > maxCol) maxCol = col[k] + 1; });
  var block = sheet.getRange(2, 1, n, maxCol).getValues();
  function cell(k, i) {
    if (col[k] < 0) return '';
    var v = block[i][col[k]];
    if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm');
    return normText_(v);
  }

  var start = res.startIso;
  for (var i = 0; i < n; i++) {
    var ticket = cell('ticket', i), round = cell('round', i);
    if (!ticket && !round) continue;
    res.scanned++;
    var status = cell('status', i), sku1 = cell('sku1', i), reason = cell('reason', i);
    var kind = (status === 'ส่งพ่นสี' || reason.indexOf(PICK_PAINT_WORD) >= 0 || sku1.indexOf(PICK_PAINT_WORD) >= 0)
      ? 'paint' : (sku1 ? 'nostock' : '');
    var onsite = cell('onsite', i);
    /* ฝากส่ง: ตัดออกทั้งจากฐานและรายการปัญหา */
    if (ticket.indexOf(PICK_EXCLUDE_WORD) >= 0 || onsite.indexOf(PICK_EXCLUDE_WORD) >= 0) { res.excluded.fz++; continue; }
    var rd = parsePickDate_(round);
    if (!rd.ok) { res.excluded.noRoundAll++; if (kind) res.excluded.noRound++; continue; }
    if (rd.iso < start) { if (kind) res.excluded.before++; continue; }
    /* ฐาน 100% = ทุกรายการเบิก (นับทีละแถว) แยก วันรอบเบิก|Platform */
    var platform = cell('platform', i);
    var bKey = rd.iso + '|' + (platform || 'ไม่ระบุ');
    res.base[bKey] = (res.base[bKey] || 0) + 1;
    res.baseTotal++;
    if (!kind) continue;
    /* ส่งเฉพาะฟิลด์ที่หน้าเว็บใช้ (ลดขนาดข้อมูล) */
    var pk = parsePickDate_(cell('packAt', i));
    var rec = {
      row: i + 2,
      ticket: ticket,
      onsite: onsite,
      platform: platform,
      round: { ok: true, y: rd.y, m: rd.m, iso: rd.iso },
      pack: pk.ok ? { ok: true, iso: pk.iso, time: pk.time } : { ok: false },
      status: status,
      sku1: sku1.length > 120 ? sku1.slice(0, 120) + '…' : sku1,
      kind: kind
    };
    if (reason && reason !== sku1) rec.reason = reason.length > 120 ? reason.slice(0, 120) + '…' : reason;
    res.rows.push(rec);
  }
  if (res.excluded.noRound) {
    warnings.push(warn_('PICK_BAD_ROUND', 'warn', 'มี ' + res.excluded.noRound +
      ' แถวที่เข้าเกณฑ์ไม่มีสินค้า/ส่งพ่นสีแต่อ่าน "รอบวันที่เบิกสินค้า" ไม่ได้ — ไม่ได้นับใน KPI ข้อ 3', 'pick'));
  }
  var badBase = res.excluded.noRoundAll - res.excluded.noRound;
  if (badBase > 0) {
    warnings.push(warn_('PICK_BAD_ROUND_BASE', 'warn', 'มี ' + badBase +
      ' แถวรายการเบิกปกติที่อ่าน "รอบวันที่เบิกสินค้า" ไม่ได้ — ไม่ได้นับในฐาน 100% ของ KPI ข้อ 3', 'pick'));
  }
  res.ok = true;
  return res;
}

/** ตั้งเป้าหมาย KPI ข้อ 3 (%) — เก็บใน Script Property ไม่แตะไฟล์ต้นทาง */
/** บันทึกเป้าหมาย KPI ข้อ 2 (% ทันเวลา DAT ≤ 2 วัน ขั้นต่ำ) จากปุ่ม ตั้งเป้าหมาย ในหน้าข้อ 2 */
function saveAllocConfig_(target) {
  var t = parseNum_(target, null);
  if (t === null || !isFinite(t)) throw new Error('เป้าหมาย KPI ต้องเป็นตัวเลข');
  if (t < 0 || t > 100) throw new Error('เป้าหมาย KPI ต้องอยู่ระหว่าง 0–100%');
  PropertiesService.getScriptProperties().setProperty('ALLOC_KPI_TARGET', String(t));
  return loadData();
}

function savePickConfig_(target) {
  var t = parseNum_(target, null);
  if (t === null || !isFinite(t)) throw new Error('เป้าหมาย KPI ต้องเป็นตัวเลข');
  if (t < 0 || t > 100) throw new Error('เป้าหมาย KPI ต้องอยู่ระหว่าง 0–100%');
  PropertiesService.getScriptProperties().setProperty('PICK_KPI_TARGET', String(t));
  return loadData();
}

/* =======================================================================
 * ข้อ 5 — KPI Stock Control
 * ==================================================================== */

function stockCtrlSheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(STOCKCTRL_SHEET);
  if (!sheet) {
    throw new Error('ไม่พบแท็บ "' + STOCKCTRL_SHEET + '" — ให้ import ไฟล์ "KPI Stock Control.csv" ' +
      'เป็นแท็บชื่อนี้ (หัวตารางแถว 1, ข้อมูลเริ่มแถว 2)');
  }
  return sheet;
}

function ensureStockCtrlConfig_(sheet) {
  var lp = sheet.getRange(STOCKCTRL_CFG.targetRow, STOCKCTRL_CFG.targetCol);
  var lc = sheet.getRange(STOCKCTRL_CFG.targetRow, STOCKCTRL_CFG.targetValCol);
  if (normText_(lp.getValue()) === '') lp.setValue(STOCKCTRL_CFG.targetLabel);
  if (lc.getValue() === '' || lc.getValue() === null) {
    lc.setValue(STOCKCTRL_DEFAULT_TARGET);
  }
  tryNumFmt_(lc, '0', null, 'เป้าหมายอัตราของขาด (%)');
}

function readStockCtrlCfg_(values, display, warnings) {
  var out = { target: STOCKCTRL_DEFAULT_TARGET, targetDefaulted: true };
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(STOCKCTRL_SHEET);
    if (sheet) {
      var c = sheet.getRange(STOCKCTRL_CFG.targetRow, STOCKCTRL_CFG.targetValCol).getValue();
      var cn = parseNum_(c, null);
      if (cn !== null && isFinite(cn) && cn >= 0 && cn <= 1000) {
        out.target = cn;
        out.targetDefaulted = false;
        return out;
      }
    }
  } catch (e) {}
  try {
    var v = values && values[STOCKCTRL_CFG.targetRow - 1];
    var d = display && display[STOCKCTRL_CFG.targetRow - 1];
    if (v && v[STOCKCTRL_CFG.targetValCol - 1] !== '' && v[STOCKCTRL_CFG.targetValCol - 1] !== null) {
      var cn2 = parseNum_(v[STOCKCTRL_CFG.targetValCol - 1], d ? d[STOCKCTRL_CFG.targetValCol - 1] : null);
      if (cn2 !== null && isFinite(cn2) && cn2 >= 0 && cn2 <= 1000) {
        out.target = cn2;
        out.targetDefaulted = false;
        return out;
      }
    }
  } catch (e2) {}
  if (warnings) {
    warnings.push(warn_('STOCKCTRL_NO_TARGET', 'warn',
      'ยังไม่ได้ตั้งเป้าหมายอัตราของขาดใน "' + STOCKCTRL_SHEET + '!Q1" — ใช้ค่าเริ่มต้น ' +
      STOCKCTRL_DEFAULT_TARGET + '%', 'stockCtrl'));
  }
  return out;
}

function isBlankStockCtrlRow_(v) {
  if (!v) return true;
  var a = normText_(v[0]);
  var b = normText_(v[1]);
  var c = normText_(v[2]);
  if (a === '') return (b === '' && c === '');
  return false;
}

function readStockCtrl_(ss, now, warnings) {
  var todayIso = Utilities.formatDate(now, 'Asia/Bangkok', 'yyyy-MM-dd');
  var res = {
    ok: false, reason: '', sheet: STOCKCTRL_SHEET,
    target: STOCKCTRL_DEFAULT_TARGET, targetDefaulted: true,
    targetCell: STOCKCTRL_SHEET + '!Q' + STOCKCTRL_CFG.targetRow,
    rows: [], rowCount: 0, headerOk: false,
    todayIso: todayIso
  };

  var sheet = null;
  try { sheet = ss.getSheetByName(STOCKCTRL_SHEET); } catch (err) { sheet = null; }
  if (!sheet) {
    res.reason = 'ยังไม่มีแท็บ "' + STOCKCTRL_SHEET + '" ในไฟล์นี้ — ' +
      'ให้ import ไฟล์ "KPI Stock Control.csv" เป็นแท็บชื่อนี้ (หัวตารางแถว 1, ข้อมูลเริ่มแถว 2) ข้อ 1 และข้อ 2 ยังทำงานปกติ';
    if (warnings) warnings.push(warn_('STOCKCTRL_SHEET_MISSING', 'info', res.reason, 'stockCtrl'));
    return res;
  }

  var lastRow, lastCol;
  try {
    lastRow = sheet.getLastRow();
    lastCol = sheet.getLastColumn();
  } catch (err) {
    res.reason = 'อ่านแท็บ "' + STOCKCTRL_SHEET + '" ไม่สำเร็จ: ' + (err && err.message ? err.message : String(err));
    if (warnings) warnings.push(warn_('STOCKCTRL_SHEET_MISSING', 'error', res.reason, 'stockCtrl'));
    return res;
  }

  if (lastRow < STOCKCTRL_DATA_START) {
    res.ok = true;
    res.reason = 'แท็บ "' + STOCKCTRL_SHEET + '" ยังไม่มีข้อมูล';
    return res;
  }

  var readRows = Math.min(lastRow, STOCKCTRL_SCAN_ROW + 50);
  var readCols = Math.max(STOCKCTRL_CFG.targetValCol, Math.min(lastCol, 26));
  var rng = sheet.getRange(1, 1, readRows, readCols);
  var values = rng.getValues();
  var display = rng.getDisplayValues();

  var cfg = readStockCtrlCfg_(values, display, warnings);
  res.target = cfg.target;
  res.targetDefaulted = cfg.targetDefaulted;

  var head = values[0] || [];
  res.headerOk = (normKey_(head[0]).indexOf('เดือน') === 0);

  var rows = [];
  for (var i = STOCKCTRL_DATA_START - 1; i < values.length; i++) {
    var v = values[i];
    var d = display[i];
    if (isBlankStockCtrlRow_(v)) continue;
    var month = normText_(v[0]);
    if (month === '') continue;
    var issued = parseNum_(v[1], d ? d[1] : null);
    var shortv = parseNum_(v[2], d ? d[2] : null);
    if (issued === null || !isFinite(issued)) issued = 0;
    if (shortv === null || !isFinite(shortv)) shortv = 0;
    rows.push({
      row: i + 1,
      month: month,
      issued: issued,
      short: shortv,
      kpi: null,
      status: ''
    });
  }

  res.rows = rows;
  res.rowCount = rows.length;
  res.ok = true;
  return res;
}

function recomputeStockCtrl_(sheet) {
  if (!sheet) sheet = stockCtrlSheet_();
  ensureStockCtrlConfig_(sheet);
  var cfg = readStockCtrlCfg_([], [], null);
  var target = cfg.target;

  var lastRow = sheet.getLastRow();
  if (lastRow < STOCKCTRL_DATA_START) return cfg;

  var readRows = Math.min(lastRow, STOCKCTRL_SCAN_ROW + 80);
  var rng = sheet.getRange(1, 1, readRows, 5);
  var values = rng.getValues();

  // compute month rows
  for (var i = STOCKCTRL_DATA_START - 1; i < values.length; i++) {
    var v = values[i];
    var month = normText_(v[0]);
    if (month === '') continue;
    if (month === STOCKCTRL_TOTAL_LABEL || month === 'รวมทั้งปี') continue;

    var issued = parseNum_(v[1], null);
    var shortv = parseNum_(v[2], null);
    if (issued === null || !isFinite(issued)) issued = 0;
    if (shortv === null || !isFinite(shortv)) shortv = 0;

    var kpi = null;
    var status = ST_NODATA;
    if (issued > 0) {
      kpi = (shortv / issued) * 100;
      if (kpi <= target + 1e-9) {
        status = ST_PASS;
      } else {
        status = ST_FAIL;
      }
    } else {
      status = ST_NODATA;
    }

    sheet.getRange(i + 1, 4, 1, 2).setValues([[kpi === null ? '' : kpi, status]]);
  }
  tryNumFmt_(sheet.getRange(STOCKCTRL_DATA_START, 4, Math.max(1, readRows - STOCKCTRL_DATA_START + 1), 1), '0.00"%"', null, 'อัตราของขาด (KPI)');

  // compute YTD
  var totalIssued = 0, totalShort = 0;
  for (var j = STOCKCTRL_DATA_START - 1; j < values.length; j++) {
    var vv = values[j];
    var mm = normText_(vv[0]);
    if (mm === '' || mm === STOCKCTRL_TOTAL_LABEL || mm === 'รวมทั้งปี') continue;
    var ii = parseNum_(vv[1], null);
    var ss2 = parseNum_(vv[2], null);
    if (ii !== null && isFinite(ii)) totalIssued += ii;
    if (ss2 !== null && isFinite(ss2)) totalShort += ss2;
  }

  var ytdKpi = null, ytdStatus = ST_NODATA;
  if (totalIssued > 0) {
    ytdKpi = (totalShort / totalIssued) * 100;
    if (ytdKpi <= target + 1e-9) ytdStatus = ST_PASS; else ytdStatus = ST_FAIL;
  }

  var ytdRow = -1;
  for (var k = STOCKCTRL_DATA_START - 1; k < values.length; k++) {
    var mv = normText_(values[k][0]);
    if (mv === STOCKCTRL_TOTAL_LABEL || mv === 'รวมทั้งปี') { ytdRow = k + 1; break; }
  }
  if (ytdRow < 0) {
    ytdRow = Math.max(STOCKCTRL_DATA_START + 13, lastRow + 1);
    sheet.getRange(ytdRow, 1).setValue(STOCKCTRL_TOTAL_LABEL);
  }
  sheet.getRange(ytdRow, 2).setValue(totalIssued);
  sheet.getRange(ytdRow, 3).setValue(totalShort);
  sheet.getRange(ytdRow, 4).setValue(ytdKpi === null ? '' : ytdKpi);
  sheet.getRange(ytdRow, 5).setValue(ytdStatus);
  tryNumFmt_(sheet.getRange(ytdRow, 2), '#,##0', null, 'จำนวนรายการเบิกทั้งหมด');
  tryNumFmt_(sheet.getRange(ytdRow, 3), '#,##0', null, 'จำนวนรายการที่ไม่มีสินค้าส่ง');
  tryNumFmt_(sheet.getRange(ytdRow, 4), '0.00"%"', null, 'อัตราของขาด (KPI)');

  return cfg;
}

function aggregateStockCtrl_(res, year, now) {
  if (!res || !res.ok) return res;
  var target = res.target !== undefined && res.target !== null ? res.target : STOCKCTRL_DEFAULT_TARGET;
  var rows = res.rows || [];
  var yr = (year === null || year === undefined) ? null : Math.round(year);
  res.year = yr;

  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(STOCKCTRL_SHEET);
    if (sheet) recomputeStockCtrl_(sheet);
  } catch (e) {}

  try {
    var ss2 = SpreadsheetApp.getActiveSpreadsheet();
    res = readStockCtrl_(ss2, now, []);
  } catch (e2) {}

  target = res.target !== undefined && res.target !== null ? res.target : STOCKCTRL_DEFAULT_TARGET;
  rows = res.rows || [];

  var months = [];
  var totalIssued = 0, totalShort = 0;
  rows.forEach(function (r) {
    if (r.month === STOCKCTRL_TOTAL_LABEL || r.month === 'รวมทั้งปี') return;
    var issued = r.issued || 0;
    var shortv = r.short || 0;
    totalIssued += issued;
    totalShort += shortv;
    var kpi = null;
    var status = ST_NODATA;
    if (issued > 0) {
      kpi = (shortv / issued) * 100;
      status = kpi <= target + 1e-9 ? ST_PASS : ST_FAIL;
    } else {
      status = ST_NODATA;
    }
    months.push({
      month: r.month,
      label: r.month,
      issued: issued,
      short: shortv,
      kpi: kpi,
      status: status,
      isPass: status === ST_PASS,
      row: r.row
    });
  });

  var monthIdx = {};
  STOCKCTRL_MONTHS.forEach(function (m, i) { monthIdx[m] = i; });
  function stockCtrlMonthOrder_(name) {
    /* ต้องเช็ก hasOwnProperty เพราะ ม.ค. = index 0 — ถ้าใช้ (idx || 99) จะกลายเป็น 99
       แล้วเดือนมกราคมไปต่อท้ายตาราง (บักเดิม) */
    return Object.prototype.hasOwnProperty.call(monthIdx, name) ? monthIdx[name] : 99;
  }
  months.sort(function (a, b) {
    return stockCtrlMonthOrder_(a.month) - stockCtrlMonthOrder_(b.month);
  });

  var ytdKpi = null, ytdStatus = ST_NODATA;
  if (totalIssued > 0) {
    ytdKpi = (totalShort / totalIssued) * 100;
    ytdStatus = ytdKpi <= target + 1e-9 ? ST_PASS : ST_FAIL;
  }

  res.months = months;
  res.totals = {
    issued: totalIssued,
    short: totalShort,
    kpi: ytdKpi,
    status: ytdStatus,
    isPass: ytdStatus === ST_PASS,
    target: target
  };
  res.target = target;
  res.ok = true;
  return res;
}

function saveStockCtrlMonth_(input) {
  var clean = input || {};
  return withSheetLock_(function () {
    var sheet = stockCtrlSheet_();
    var last = sheet.getLastRow();
    var row = clean.row ? parseInt(clean.row, 10) : null;
    if (!row || row < STOCKCTRL_DATA_START || row > Math.max(last, STOCKCTRL_DATA_START + 30)) {
      throw new Error('แถวที่ต้องการแก้ไขไม่ถูกต้อง');
    }
    var issued = parseNum_(clean.issued, null);
    var shortv = parseNum_(clean.short, null);
    if (issued === null || !isFinite(issued) || issued < 0) throw new Error('จำนวนรายการเบิกทั้งหมดต้องเป็นตัวเลข >= 0');
    if (shortv === null || !isFinite(shortv) || shortv < 0) throw new Error('จำนวนรายการที่ไม่มีสินค้าส่งต้องเป็นตัวเลข >= 0');
    if (shortv > issued) throw new Error('จำนวนที่ไม่มีสินค้าส่งต้องไม่เกินจำนวนเบิกทั้งหมด');

    sheet.getRange(row, 2, 1, 2).setValues([[issued, shortv]]);
    tryNumFmt_(sheet.getRange(row, 2), '#,##0', null, 'จำนวนรายการเบิกทั้งหมด');
    tryNumFmt_(sheet.getRange(row, 3), '#,##0', null, 'จำนวนรายการที่ไม่มีสินค้าส่ง');

    ensureStockCtrlConfig_(sheet);
    recomputeStockCtrl_(sheet);
    SpreadsheetApp.flush();
    return loadData();
  });
}

function saveStockCtrlConfig_(target) {
  var t = parseNum_(target, null);
  if (t === null || !isFinite(t)) throw new Error('เป้าหมายอัตราของขาดต้องเป็นตัวเลข');
  if (t < 0 || t > 1000) throw new Error('เป้าหมายอัตราของขาดต้องอยู่ระหว่าง 0–1000%');
  return withSheetLock_(function () {
    var sheet = stockCtrlSheet_();
    ensureStockCtrlConfig_(sheet);
    var lp = sheet.getRange(STOCKCTRL_CFG.targetRow, STOCKCTRL_CFG.targetCol);
    var lc = sheet.getRange(STOCKCTRL_CFG.targetRow, STOCKCTRL_CFG.targetValCol);
    if (normText_(lp.getValue()) === '') lp.setValue(STOCKCTRL_CFG.targetLabel);
    lc.setValue(t);
    tryNumFmt_(lc, '0', null, 'เป้าหมายอัตราของขาด (%)');
    recomputeStockCtrl_(sheet);
    SpreadsheetApp.flush();
    return loadData();
  });
}


function setupSheets_(apply) {
  var lines = [];
  var stamp = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'dd/MM/yyyy HH:mm:ss');

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('กรุณาเปิดสคริปต์นี้จาก Google Sheets ที่ต้องการจัดโครงสร้าง');

  lines.push('จัดโครงสร้างชีต — ' + (apply ? 'เขียนจริง' : 'ตรวจสอบก่อน (ยังไม่เขียน)'));
  lines.push('ไฟล์ : ' + ss.getName());
  lines.push('เวลา : ' + stamp);
  lines.push('');

  /* ---------- ชีททะเบียนเหตุ ---------- */
  var inc = ss.getSheetByName(INCIDENT_SHEET);
  var incIsNew = !inc;
  if (incIsNew) {
    lines.push('จะสร้างแท็บใหม่ "' + INCIDENT_SHEET + '"');
  } else {
    lines.push('ใช้แท็บเดิม "' + INCIDENT_SHEET + '"');
  }

  var existingIncidents = 0;
  if (inc && inc.getLastRow() >= INCIDENT_DATA_ROW) {
    var probe = inc.getRange(INCIDENT_DATA_ROW, 1,
      Math.min(inc.getLastRow(), MAX_SCAN_ROW) - INCIDENT_DATA_ROW + 1, 5).getValues();
    existingIncidents = probe.filter(function (r) {
      return r[0] !== '' || r[1] !== '' || r[2] !== '' || (r[4] !== '' && r[4] !== null);
    }).length;
  }
  lines.push('  ข้อมูลเหตุที่มีอยู่แล้ว : ' + existingIncidents + ' แถว (แถว ' +
    INCIDENT_DATA_ROW + ' ลงไป — จะไม่ถูกแตะ)');

  var headNow = inc
    ? inc.getRange(INCIDENT_HEADER_ROW, 1, 1, INCIDENT_FIELDS.length)
        .getValues()[0].map(normKey_).join('|')
    : '';
  var headWant = INCIDENT_FIELDS.map(function (f) { return normKey_(f.label); }).join('|');
  if (inc && headNow === headWant) {
    lines.push('  หัวตารางแถว ' + INCIDENT_HEADER_ROW + ' ถูกต้องอยู่แล้ว');
  } else {
    lines.push('  จะเขียนหัวตารางแถว ' + INCIDENT_HEADER_ROW);
  }
  lines.push('  จะเขียนค่าตั้ง: A' + INCIDENT_META_ROW_YEAR + ' = "' +
    'ปีรายงาน" | B' + INCIDENT_META_ROW_YEAR + ' = ปี');
  lines.push('                 A' + INCIDENT_META_ROW_TARGET + ' = "เป้าหมาย KPI" | B' +
    INCIDENT_META_ROW_TARGET + ' = เป้าหมาย');
  lines.push('');

  /* ---------- ชีทสรุป ---------- */
  var sum = ss.getSheetByName(SUMMARY_SHEET);
  var sumIsNew = !sum;
  if (sumIsNew) {
    lines.push('จะสร้างแท็บใหม่ "' + SUMMARY_SHEET + '"');
  } else {
    lines.push('ใช้แท็บเดิม "' + SUMMARY_SHEET + '"');
  }

  var existingStock = 0;
  if (sum && sum.getLastRow() >= SUMMARY_DATA_ROW) {
    var p2 = sum.getRange(SUMMARY_DATA_ROW, 1, MONTHS_PER_YEAR, 6).getValues();
    existingStock = p2.filter(function (r) { return normText_(r[0]) !== ''; }).length;
  }
  lines.push('  แถวรายเดือนที่มีอยู่แล้ว : ' + existingStock + ' / ' + MONTHS_PER_YEAR + ' แถว');
  if (existingStock) {
    lines.push('  ⚠ จะไม่ลบค่าสต็อกเดิม แต่จะเขียนทับคอลัมน์ A (เดือน) และสูตร C–F');
    lines.push('    ตรวจสอบให้แน่ใจว่าเดือนในคอลัมน์ A ตรงกับปีรายงานก่อนรัน');
  }
  lines.push('  จะเขียนหัวตารางแถว ' + SUMMARY_HEADER_ROW + ' และสูตรแถว ' +
    SUMMARY_DATA_ROW + '–' + (SUMMARY_DATA_ROW + MONTHS_PER_YEAR - 1));
  lines.push('');

  if (!apply) {
    lines.push('ยังไม่ได้เขียนอะไร — เมื่อพร้อมให้เรียกฟังก์ชัน setupSheetsRun()');
    return lines.join('\n');
  }

  /* ---------- สร้างแท็บที่ยังไม่มี (เฉพาะตอนเขียนจริง) ---------- */
  if (incIsNew) inc = ss.insertSheet(INCIDENT_SHEET);
  if (sumIsNew) sum = ss.insertSheet(SUMMARY_SHEET);

  /* ---------- เขียนชีททะเบียนเหตุ ---------- */
  inc.getRange(1, 1).setValue('KPI ความเสียหายจากการจัดเก็บใน WH');
  inc.getRange(1, 1).setFontSize(14).setFontWeight('bold');

  // หมายเหตุ: ต้องอ้างเซลล์จาก inc โดยตรง — Range ไม่มีเมธอด getRange()
  var yearCell = inc.getRange(INCIDENT_META_ROW_YEAR, 2);
  inc.getRange(INCIDENT_META_ROW_YEAR, 1).setValue('ปีรายงาน').setFontWeight('bold');
  var yCur = yearCell.getValue();
  if (yCur === '' || yCur === null) yearCell.setValue(new Date().getFullYear());

  var targetCell = inc.getRange(INCIDENT_META_ROW_TARGET, 2);
  inc.getRange(INCIDENT_META_ROW_TARGET, 1).setValue('เป้าหมาย KPI').setFontWeight('bold');
  var tCur = targetCell.getValue();
  var tNum = (typeof tCur === 'number' && isFinite(tCur)) ? tCur : null;
  var tFixed = false;
  if (tNum === null && KPI_TARGET_AUTO) {
    /* เซลล์ว่างหรือเป็นข้อความที่อ่านเป็นตัวเลขไม่ได้ — เขียนค่าเริ่มต้นเป็นตัวเลขจริง
       ค่า 0 ที่ผู้ใช้ตั้งเองถือว่าใช้ได้ จึงไม่ถูกเขียนทับ */
    targetCell.setValue(KPI_TARGET_PCT);
    tFixed = true;
  }
  tryNumFmt_(targetCell, PCT_NUMFMT, lines, 'เป้าหมาย KPI (B' + INCIDENT_META_ROW_TARGET + ')');

  var hdr = INCIDENT_FIELDS.map(function (f) { return f.label; });
  inc.getRange(INCIDENT_HEADER_ROW, 1, 1, hdr.length).setValues([hdr]);
  inc.getRange(INCIDENT_HEADER_ROW, 1, 1, hdr.length)
    .setFontWeight('bold').setBackground('#e8eefb');

  // จัดรูปแบบคอลัมน์ข้อมูล (ไม่แตะค่าที่มีอยู่)
  tryNumFmt_(
    inc.getRange(INCIDENT_DATA_ROW, mapCol_(INCIDENT_FIELDS, 'date'), MAX_SCAN_ROW - INCIDENT_DATA_ROW, 1),
    'dd/MM/yyyy', lines, 'คอลัมน์วันที่พบ');
  tryNumFmt_(
    inc.getRange(INCIDENT_DATA_ROW, mapCol_(INCIDENT_FIELDS, 'qty'), MAX_SCAN_ROW - INCIDENT_DATA_ROW, 1),
    '#,##0', lines, 'คอลัมน์จำนวน');

  inc.setFrozenRows(INCIDENT_HEADER_ROW);
  [220, 180, 110, 320, 110, 150, 140, 140, 180, 140, 110, 200]
    .forEach(function (w, i) { inc.setColumnWidth(i + 1, w); });

  /* ---------- เขียนชีทสรุป ---------- */
  var year = parseInt(inc.getRange(INCIDENT_META_ROW_YEAR, 2).getValue(), 10);
  if (!isFinite(year) || year < 2000) year = new Date().getFullYear();

  sum.getRange(SUMMARY_HEADER_ROW, 1, 1, SUMMARY_FIELDS.length)
    .setValues([SUMMARY_FIELDS.map(function (f) { return f.label; })]);
  sum.getRange(SUMMARY_HEADER_ROW, 1, 1, SUMMARY_FIELDS.length)
    .setFontWeight('bold').setBackground('#e8eefb');

  var incQ = q(INCIDENT_SHEET);
  var incDateQ = q(INCIDENT_SHEET);
  var first = INCIDENT_DATA_ROW;
  var last = MAX_SCAN_ROW;

  for (var i = 0; i < MONTHS_PER_YEAR; i++) {
    var r = SUMMARY_DATA_ROW + i;

    // A: วันที่จริง 1 ของเดือน → แสดงเป็นชื่อเดือนไทย
    sum.getRange(r, 1).setValue(new Date(year, i, 1));
    tryNumFmt_(sum.getRange(r, 1), TH_MONTH_FORMAT, lines, 'ชื่อเดือน (คอลัมน์ A ที่แถว ' + r + ')');

    // C: เสียหายรวม = SUMIFS จากทะเบียนเหตุ
    sum.getRange(r, 3).setFormula(
      '=SUMIFS(' + incQ + '!$E$' + first + ':$E$' + last + ',' +
                incDateQ + '!$A$' + first + ':$A$' + last + ',">="&$A' + r + ',' +
                incDateQ + '!$A$' + first + ':$A$' + last + ',"<="&EOMONTH($A' + r + ',0))');

    // D: KPI = เสียหายรวม / สต็อกสิ้นเดือน × 100
    sum.getRange(r, 4).setFormula(
      '=IF(OR($B' + r + '="",$B' + r + '=0),"",$C' + r + '/$B' + r + '*100)');
    tryNumFmt_(sum.getRange(r, 4), PCT_NUMFMT, lines, 'KPI (คอลัมน์ D ที่แถว ' + r + ')');

    // E: เป้าหมาย = ดึงจากชีททะเบียนเหตุ
    sum.getRange(r, 5).setFormula('=' + incQ + '!$B$' + INCIDENT_META_ROW_TARGET);
    tryNumFmt_(sum.getRange(r, 5), PCT_NUMFMT, lines, 'เป้าหมาย (คอลัมน์ E ที่แถว ' + r + ')');

    // F: สถานะ
    sum.getRange(r, 6).setFormula(
      '=IF(OR($B' + r + '="",$B' + r + '=0),"' + ST_PENDING + '",' +
      'IF(ABS(N($D' + r + '))<=ABS(N($E' + r + ')),"' + ST_PASS + '","' + ST_FAIL + '"))');
  }

  tryNumFmt_(sum.getRange(SUMMARY_DATA_ROW, 2, MONTHS_PER_YEAR, 1), '#,##0', lines, 'สต็อกสิ้นเดือน (คอลัมน์ B)');
  tryNumFmt_(sum.getRange(SUMMARY_DATA_ROW, 3, MONTHS_PER_YEAR, 1), '#,##0', lines, 'เสียหายรวม (คอลัมน์ C)');
  sum.setFrozenRows(SUMMARY_HEADER_ROW);
  [130, 150, 140, 100, 100, 140].forEach(function (w, i) { sum.setColumnWidth(i + 1, w); });

  // ใส่คำอธิบายสั้น ๆ ด้านขวา
  sum.getRange(1, 8).setValue('วิธีใช้');
  sum.getRange(1, 8).setFontWeight('bold');
  sum.getRange(2, 8).setValue('กรอกเฉพาะคอลัมน์ B (สต็อกสิ้นเดือน) — คอลัมน์ C–F เป็นสูตรอัตโนมัติ');
  sum.getRange(3, 8).setValue('คอลัมน์ A เก็บเป็นวันที่จริง 1 ของเดือน เพื่อให้ SUMIFS จับคู่กับ "' +
    INCIDENT_SHEET + '!"วันที่พบ" ได้');
  sum.getRange(4, 8).setValue('ต้องกรอกคอลัมน์ "วันที่พบ" ในชีททะเบียนเหตุเป็นวันที่จริง (ไม่ใช่ข้อความ)');
  sum.getRange(1, 8, 4, 1).setWrap(true).setFontSize(10).setFontColor('#5b6b7f');

  lines.push('เขียนเรียบร้อย');
  lines.push('  "' + INCIDENT_SHEET + '": ค่าตั้งแถว ' + INCIDENT_META_ROW_YEAR + '–' +
    INCIDENT_META_ROW_TARGET + ', หัวตารางแถว ' + INCIDENT_HEADER_ROW +
    ', ข้อมูล ' + existingIncidents + ' แถวเดิมไม่ถูกแตะ');
  lines.push('  "' + SUMMARY_SHEET + '": หัวตารางแถว ' + SUMMARY_HEADER_ROW +
    ', สูตรแถว ' + SUMMARY_DATA_ROW + '–' + (SUMMARY_DATA_ROW + MONTHS_PER_YEAR - 1) +
    ' (ปี ' + year + ')');
  lines.push('');
  lines.push('ขั้นต่อไป: เปิดชีททะเบียนเหตุแล้วกรอกคอลัมน์ "วันที่พบ" เป็นวันที่จริง');
  lines.push('หากคอลัมน์ A ของชีทสรุงแสดงชื่อเดือนไม่ใช่ภาษาไทย ให้เปลี่ยนภาษาของไฟล์เป็นไทย ' +
    '(ไฟล์ → ภาษา) แล้วลองอีกครั้ง');

  return lines.join('\n');
}

/** ครอบชื่อแท็บสำหรับใส่ในสูตร (มีช่องว่างต้องใส่เครื่องหมายคำพูด) */
function q(sheetName) {
  return /[^A-Za-z0-9_]/.test(sheetName) ? "'" + sheetName.replace(/'/g, "''") + "'" : sheetName;
}

/** ตำแหน่งคอลัมน์ (1-based) ของฟิลด์ตามลำดับ INCIDENT_FIELDS */
function mapCol_(fields, key) {
  for (var i = 0; i < fields.length; i++) {
    if (fields[i].key === key) return i + 1;
  }
  return 1;
}
