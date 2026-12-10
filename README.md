# KPI ความเสียหายจากการจัดเก็บใน WH — หน้าเว็บ (GitHub Pages)

หน้าเว็บ: https://ronnakornemmotor-dotcom.github.io/kpi-wh/

หน้านี้เป็นหน้าเว็บอย่างเดียว ข้อมูลทั้งหมดอยู่ใน Google Sheets และอ่าน/เขียนผ่าน Google Apps Script Web App (`/exec`)

## วิธีใช้
- **ดูข้อมูล**: เปิดลิงก์ได้เลย ไม่ต้องล็อกอิน
- **เพิ่ม / แก้ไข / ลบ / ตั้งเป้าหมาย**: ระบบจะถาม **PIN ของทีม** ครั้งแรกที่กดบันทึก แล้วจำไว้จนกว่าจะปิดแท็บ
  - ใส่ PIN ผิดติดกัน 10 ครั้ง ระบบจะพักการแก้ไข 15 นาที
- ข้อมูลไม่ขึ้น ให้กด **ลองใหม่** หรือ **รีเฟรชข้อมูล**

## โครงสร้าง
| ไฟล์ | หน้าที่ |
|---|---|
| `index.html` | โครงหน้าเว็บ |
| `config.js` | **ที่อยู่ API (`/exec`) อยู่ที่นี่ที่เดียว** |
| `assets/css/app.css`, `assets/js/app.js`, `assets/img/logo.jpg` | สไตล์ สคริปต์ โลโก้ |
| `apps-script/Code.gs` | สำเนาโค้ดฝั่งเซิร์ฟเวอร์ไว้อ้างอิง (ตัด Sheet ID ออกแล้ว) |
| `.nojekyll` | ให้ GitHub Pages เสิร์ฟไฟล์ตามจริง |

ไฟล์ในโฟลเดอร์นี้**สร้างจาก** `Index.html` และ `Code.gs` ในโฟลเดอร์โปรเจกต์หลัก ด้วย `node tools/build_pages.js` อย่าแก้ไฟล์ใน `web/` ตรง ๆ

## API (Apps Script)
- `GET  /exec?action=boot`: ข้อมูลจากแคช (เร็ว)
- `GET  /exec?action=getData`: อ่านสดทุกไฟล์
- `POST /exec` body (`Content-Type: text/plain`) = `{"action","args","pin"}`
  - action ที่เขียนได้: `saveTarget`, `saveMonthStock`, `saveIncident`, `deleteIncident`, `saveAgingConfig`,
    `saveAllocConfig`, `savePickConfig`, `saveStockCtrlMonth`, `saveStockCtrlConfig`
- ตอบกลับเสมอ `{ ok, data, message, code }`

Script Properties ที่ต้องมี (Apps Script > Project Settings > Script Properties):

| ชื่อ | ค่า |
|---|---|
| `EDIT_PIN` | PIN ของทีม (ไม่ตั้ง = ปิดการแก้ไขทั้งหมด) |
| `REPAIR_SS_ID`, `PICK_SS_ID`, `ALLOC_SHEET_URL` | ไม่บังคับ ถ้าจะใช้แทนค่าในโค้ด |

Deploy: **Execute as = Me**, **Who has access = Anyone** (ไม่ใช่ "Anyone with Google account")

## วิธีอัปเดต
**แก้หน้าเว็บ** (แก้ `Index.html` ในโปรเจกต์หลัก):
```powershell
node tools/build_pages.js
cd web; git add -A; git commit -m "อธิบายสิ่งที่แก้"; git push
```
GitHub Pages จะอัปเดตภายในไม่กี่นาที ไฟล์ css/js มี `?v=` ใหม่ทุกครั้งที่ build มือถือจึงไม่ค้าง cache เก่า

**แก้ `Code.gs`**: วางโค้ดใน Apps Script แล้ว **Deploy > Manage deployments > Edit (ดินสอ) > Version: New version > Deploy**
URL `/exec` จะเหมือนเดิม จากนั้นรัน `node tools/build_pages.js` แล้ว push เพื่ออัปเดตสำเนา `apps-script/Code.gs`

**เปลี่ยน URL `/exec`**: `node tools/build_pages.js https://script.google.com/macros/s/xxxx/exec` แล้ว push

## Rollback
- หน้าเว็บ: `git revert <commit>` แล้ว `git push`
- Apps Script: Manage deployments > Edit > เลือกเวอร์ชันก่อนหน้า > Deploy

## ทดสอบในเครื่อง
```powershell
node tools/mock_api.js            # API จำลอง PIN = 1234
py -m http.server 8000 --directory web
```
เปิด http://localhost:8000 (ห้ามเปิดจาก file://) และชี้ `config.js` ไปที่ `http://localhost:8787/exec` ชั่วคราว
