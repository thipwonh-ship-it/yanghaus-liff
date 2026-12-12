/**
 * YANG Haus — จดบัญชีผ่าน LINE (หลังบ้าน)
 * ผูกกับ Google Sheet "YANG Haus บัญชีซื้อ-ขาย 2026"
 *
 * Deploy: Apps Script → Deploy → New deployment → Web app
 *   Execute as: Me / Who has access: Anyone
 * Script Properties (Project Settings → Script properties):
 *   GEMINI_API_KEY   = คีย์จาก https://aistudio.google.com/apikey  (ไม่ใส่ = กรอกเองทุกช่อง)
 *   LINE_CHANNEL_ID  = Channel ID ของ LINE Login channel "YH ขนส่ง Login" (หน้า Basic settings)
 *   COD_ADMINS       = LINE userId ของผู้ดูแล คั่นด้วย , (ดู userId ได้ท้ายหน้าฟอร์ม) — ผู้ดูแลตั้งได้อีกทางที่แท็บ "ผู้ใช้" บทบาท = ผู้ดูแล
 *   LINE_OA_TOKEN    = (ใช้เฉพาะตอนตั้งริชเมนูชุดผู้ดูแล) Channel access token ของ OA "YH In House"
 *
 * สิทธิ์ (ตั้งแต่ 2026-11-24): ทุกคำขอต้องยืนยันตัวตนกับ LINE · แท็บ "ผู้ใช้" คอลัมน์ C = ผู้ดูแล / พนักงาน / รออนุมัติ / ปิด
 *   พนักงาน ใช้ได้แค่: ส่ง COD + ตั้งเบิก · ที่เหลือ (ค่าใช้จ่าย/ซื้อ/ขาย/สต๊อก/dashboard/อนุมัติเบิก/จ่ายคืน) เฉพาะผู้ดูแล
 * เงิน (ตั้งแต่ 2026-12-12): ปุ่มค่าใช้จ่าย/ซื้อ = เงินบริษัทจ่ายเท่านั้น · ออกเงินตัวเอง (ทุกคน) → ตั้งเบิก → อนุมัติ (ลงบัญชี) → จ่ายคืน (แท็บ จ่ายคืน)
 */
const SHEET_ID  = '17gY8l9pkJjIXqZWRfStYwga-xasJjef97HaHfI7KIB4';
const FOLDER_ID = '1Pfy5Bo6vfkxWDyglsAJwDhg9rh5pajV-';   // โฟลเดอร์ ส่งบัญชี
// รุ่นที่อยากใช้ตามลำดับ (prefix พอ) — ระบบดึงรายชื่อรุ่นที่มีจริงจาก Google แล้วจับคู่ ถ้ารุ่นแรกล้น (503/429) จะไปรุ่นถัดไป
const GEMINI_PREFER = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-3', 'gemini-2.5-flash'];

const TAB_EXP = 'ค่าใช้จ่าย';
const TAB_BUY = 'ซื้อ';
const TAB_COD = 'COD';
const TAB_SALE = 'ขาย';
const TAB_CFG = 'ตั้งค่า';
const TAB_USER = 'ผู้ใช้';
const TAB_CLAIM = 'ตั้งเบิก';
const ROLE_ADMIN = 'ผู้ดูแล', ROLE_STAFF = 'พนักงาน', ROLE_PENDING = 'รออนุมัติ', ROLE_OFF = 'ปิด';
const MAX_PENDING = 30;       // กันคนนอกที่ได้ลิงก์มากดจนแท็บผู้ใช้บวม
const SESS_SEC = 21600;       // อายุ session 6 ชม. (ID token ของ LINE หมดใน ~1 ชม. → กรอกฟอร์มนานไม่หลุด)
const CL_WAIT = 'รออนุมัติ', CL_DUE = 'ค้างจ่ายคืน', CL_PAID = 'จ่ายคืนครบ', CL_REJECT = 'ตีกลับ';
const CL_CANCEL = 'ยกเลิก';      // คนเบิกลบใบของตัวเองก่อนอนุมัติ — แถวยังอยู่ในชีท (เลขที่ไม่ซ้ำ) แต่ไม่แสดงในหน้าจอ
const CL_PAID_OLD = 'จ่ายแล้ว';   // สถานะรุ่นก่อน 2026-12-12 (อนุมัติ = จ่ายแล้ว) อ่านเป็น จ่ายคืนครบ
const TAB_REPAY = 'จ่ายคืน';
const SUB_CLAIM = 'ตั้งเบิก (รออนุมัติ)';
const SUB_SLIP = 'สลิปจ่ายคืนตั้งเบิก';
const CAT_SHIP = 'Lalamove/ค่าส่งสินค้า';
// เบอร์ของเราเอง (บจก.ตามโกล์บ / YANG Haus) — ห้ามถือเป็นเบอร์ลูกค้า
const OUR_PHONES = ['0811363332', '0811197855', '0811239924'];
const OUR_NAMES = ['yanghaus', 'yang haus', 'ยางเฮ้าส์', 'ตามโกล์บ', 'tamglobe', 'ทิพย์วรรณ', 'thipwon'];
const SUB_VAT = 'ภาษีซื้อ';
const SUB_OTHER = 'ใบเสร็จอื่นๆ';

function doGet() {
  return json_({ ok: true, service: 'yanghaus-account', time: new Date().toISOString() });
}

/* action ที่พนักงานใช้ได้ (นอกนั้นต้องเป็นผู้ดูแล) · save ดูตาม type: cod = พนักงานได้ */
const STAFF_ACTIONS = ['config', 'read', 'claimAdd', 'claimEdit', 'claimCancel', 'claimMine'];

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents || '{}');
    if (req.action === 'whoami') return json_(whoami_(req));
    const staffOk = STAFF_ACTIONS.indexOf(req.action) >= 0 || (req.action === 'save' && req.type === 'cod');
    const u = auth_(req, !staffOk);
    if (!u.ok) return json_(u);
    if (!req.by) req.by = u.name;
    switch (req.action) {
      case 'config': return json_(getConfig_());
      case 'read':   return json_(readReceipt_(req.image, req.mime, req.type));
      case 'save':   return json_(saveRecord_(req));
      case 'buyPending': return json_(buyPending_(req.vendor));
      case 'buyMatch':   return json_(buyMatch_(req));
      case 'codPending': return json_(codPending_());
      case 'codPaid':    return json_(codPaid_(req.items, u.name));
      case 'codList':    return json_(codList_(req.month));
      case 'dash':       return json_(dash_(req.month, req.biz));
      case 'stockList':  return json_(stockList_());
      case 'stockSave':  return json_(stockSave_(req));
      case 'claimAdd':     return json_(claimAdd_(req, u));
      case 'claimEdit':    return json_(claimEdit_(req, u));
      case 'claimCancel':  return json_(claimCancel_(req, u));
      case 'claimMine':    return json_(claimMine_(u));
      case 'claimPending': return json_(claimPending_(u));
      case 'claimApprove': return json_(claimApprove_(req, u));
      case 'claimDue':     return json_(claimDue_(u));
      case 'claimRepay':   return json_(claimRepay_(req, u));
      case 'claimPay':     return json_({ ok: false, error: 'หน้านี้เป็นรุ่นเก่า (อนุมัติ = จ่ายแล้ว ยกเลิกแล้ว) ปิดหน้านี้แล้วเปิดใหม่จากไลน์' });
      case 'claimReject':  return json_(claimReject_(req, u));
      default:       return json_({ ok: false, error: 'unknown action' });
    }
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}


/* วันที่จากฟอร์ม (yyyy-MM-dd) → Date: ปี พ.ศ. (≥2400) ลบ 543 · ปีเพี้ยน (<2020 หรือ >ปีนี้+1) → ใช้วันนี้ · กันเคส 2483-11-02 */
function parseDate_(s) {
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(s || '').trim());
  if (!m) return new Date();
  let y = Number(m[1]); const mo = Number(m[2]), da = Number(m[3]);
  if (y >= 2400) y -= 543;
  const thisY = new Date().getFullYear();
  if (y < 2020 || y > thisY + 1 || mo < 1 || mo > 12 || da < 1 || da > 31) return new Date();
  return new Date(y + '-' + String(mo).padStart(2, '0') + '-' + String(da).padStart(2, '0') + 'T00:00:00+07:00');
}

/* ---------- config: รายการ dropdown จากแท็บ ตั้งค่า ---------- */
function getConfig_() {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB_CFG);
  const col = c => sh.getRange(5, c, 40, 1).getValues().map(r => String(r[0]).trim()).filter(Boolean);
  return { ok: true, business: col(1), suppliers: col(5), categories: col(7), carriers: col(11), sources: col(13), hasAI: !!geminiKey_() };
}

/* ---------- read: ให้ Gemini อ่านใบเสร็จ ---------- */
function geminiKey_() {
  return PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
}

function readReceipt_(b64, mime, type) {
  const key = geminiKey_();
  if (!key) return { ok: true, noai: true };
  if (!b64) return { ok: false, error: 'no image' };

  const cfg = getConfig_();
  const cats = cfg.categories;
  const prompt = STOCK_PROMPTS[type] ? STOCK_PROMPTS[type] : type === 'sale' ?
    'You are reading, for bookkeeping, evidence of a sale by our shop YANG Haus (ยางเฮ้าส์ / lorcenter): a bank transfer slip received from a customer, a chat screenshot (Facebook/LINE) with an order, or a handwritten/typed bill. Return ONLY JSON with keys:\n' +
    'date (YYYY-MM-DD; Thai year พ.ศ. minus 543; empty if unreadable), ' +
    'IMPORTANT: our own shop is YANGHAUS / ยางเฮ้าส์ / บริษัท ตามโกล์บ จำกัด (phones 0811363332, 0811197855, 0811239924) — never return us as the customer. The customer is the BUYER/payer/recipient of goods. ' +
    'customer (buyer/payer name), phone (buyer phone digits only, empty if none or if it is one of our phones), province (buyer province in Thai, empty if none), ' +
    'items (what was sold, short Thai, e.g. ล้อแม็ก KAYS 17 นิ้ว x4), qty (number of pieces if clear, else 0), ' +
    'amount (sale amount paid/agreed, number), ' +
    'ref (transfer reference / slip number / order no if any), ' +
    'channel (best guess from: Facebook | LINE | ขายส่ง | อื่นๆ), confidence (0-1).'
    : type === 'cod' ?
    'You are reading a Thai parcel/COD shipping receipt or waybill (Flash Express, NNP, J&T, Kerry...) for bookkeeping. Return ONLY JSON with keys:\n' +
    'date (YYYY-MM-DD; Thai year พ.ศ. minus 543; empty if unreadable), ' +
    'carrier (best match from: ' + cfg.carriers.join(' | ') + '), ' +
    'tracking (parcel/tracking/waybill number, e.g. TH2301996BHA0G or OT6924638), ' +
    'IMPORTANT: the SENDER/shipper is always our own shop YANGHAUS / ยางเฮ้าส์ / บริษัท ตามโกล์บ จำกัด (phones 0811363332, 0811197855, 0811239924, address 756/199 ถนนมอเตอร์เวย์ ประเวศ กรุงเทพฯ). Never return the sender as customer and never return our phones as phone. The customer is the RECEIVER/consignee (ผู้รับ / To). ' +
    'customer (receiver/consignee name), phone (receiver phone, digits only, empty if none or if it is one of our phones), province (receiver province in Thai, e.g. พัทลุง, กรุงเทพมหานคร; empty if none), ' +
    'items (goods description, short Thai), ' +
    'cod_amount (amount to collect from receiver; on NNP waybill it is the number in *** after the item e.g. ***3,090; 0 if not COD), ' +
    'freight (shipping fee number), cod_fee (COD service fee number, 0 if none), vat (VAT amount shown, 0 if none), ' +
    'total_paid (total the sender paid now; 0 if paid by deduction later), ' +
    'receipt_no (receipt/document number if any), seller_tax_id (carrier 13-digit tax id, digits only, empty if none), ' +
    'confidence (0-1).'
    :
    'You are reading, for bookkeeping, one of: a Thai receipt / tax invoice photo, a screenshot of an online order page (Shopee, TikTok Shop, Lazada, Facebook, LINE, a website), or a bank transfer slip (สลิปโอนเงิน from a Thai banking app: shows payer, recipient name/account, amount, date-time, transaction ref). Return ONLY JSON with these keys:\n' +
    'doc_type (one of: tax_invoice_original (ต้นฉบับใบกำกับภาษี) | tax_invoice_copy (สำเนาใบกำกับภาษี) | delivery_note (ใบส่งสินค้า/ใบแจ้งหนี้/ใบส่งของ) | receipt | order_screenshot | transfer_slip), ' +
    'source (where it was bought, best match from: ' + cfg.sources.join(' | ') + ' — detect from app UI/logo/colors: orange=Shopee, black=TikTok, blue/Lazada; a paper receipt from a shop = หน้าร้าน), ' +
    'is_screenshot (true if this is a phone/app screenshot of an order rather than a paper receipt), ' +
    'date (YYYY-MM-DD; Thai year พ.ศ. minus 543; empty if unreadable), ' +
    'vendor (seller name as printed, no address; for a transfer slip use the recipient/payee name), ' +
    'tax_id (seller 13-digit tax ID, digits only, empty if none), ' +
    'invoice_no (document number; online order → order number; transfer slip → transaction reference/เลขที่รายการ), ' +
    'items (short Thai summary of what was bought, max 60 chars; transfer slip → use the memo/บันทึกช่วยจำ if any, else empty), ' +
    'total (grand total paid, number), ' +
    'vat (VAT amount if shown, number or 0), ' +
    'is_tax_invoice (true if the document is or references a ใบกำกับภาษี with seller tax ID and VAT line — original or copy both true; a delivery note that shows a VAT line and tax-invoice number is also true; ABB/ใบกำกับภาษีอย่างย่อ true; an order screenshot is false), ' +
    'is_goods (true if items are wheels/tires/ล้อ/ยาง bought for resale, else false), ' +
    'category (best match from this list: ' + cats.join(' | ') + '), ' +
    'confidence (0-1).';

  const body = {
    contents: [{ parts: [
      { text: prompt },
      { inline_data: { mime_type: mime || 'image/jpeg', data: b64 } }
    ]}],
    generationConfig: { temperature: 0, responseMimeType: 'application/json' }
  };
  const res = geminiFetch_(key, body);
  const code = res.getResponseCode(), raw = res.getContentText();
  Logger.log('Gemini ' + code + ' ' + raw.slice(0, 500));
  if (code !== 200) {
    let m = ''; try { m = JSON.parse(raw).error.message; } catch (e) {}
    return { ok: true, noai: true, error: 'Gemini ' + code + (m ? ': ' + m.slice(0, 120) : '') };
  }
  const out = JSON.parse(raw);
  const cand = (out.candidates || [])[0] || {};
  const text = ((cand.content || {}).parts || []).map(p => p.text || '').join('') || '';
  if (!text) return { ok: true, noai: true, error: 'ไม่มีคำตอบ (' + (cand.finishReason || out.promptFeedback?.blockReason || '?') + ')' };
  let data = {};
  try { data = JSON.parse(text.replace(/^```json|```$/g, '').trim()); } catch (e) { return { ok: true, noai: true, error: 'parse: ' + text.slice(0, 80) }; }
  return { ok: true, data: data };
}

/* ---------- save: เก็บรูปลง Drive + เขียนแถวลงชีต ---------- */
/* เขียน boolean ลงเซลล์ให้เป็น checkbox จริง — ถ้าเซลล์เคยถูกตั้ง Plain text ไว้ boolean จะกลายเป็นข้อความ "true" และสูตร VAT (G=TRUE) จะไม่ทำงาน */
function setCheckbox_(rng, val) {
  rng.setNumberFormat('General');
  rng.setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
  rng.setValue(val === true);
}

function saveRecord_(r) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  if (r.type === 'cod') return saveCod_(ss, r);
  if (r.type === 'sale') return saveSale_(ss, r);   // สิทธิ์ผู้ดูแลตรวจแล้วใน doPost
  const isBuy = r.type === 'buy';
  // ธุรกิจ: ซื้อของมาขาย = YANG Haus เสมอ · ค่าใช้จ่ายต้องระบุและต้องอยู่ในรายการ ตั้งค่า!A (ไม่มี default — กันหน้าเก่าที่ยัง cache ส่งค่าว่าง/ค่าเก่ามา)
  if (isBuy) r.business = 'YANG Haus';
  else {
    const allowed = getConfig_().business;
    if (!r.business || allowed.indexOf(r.business) < 0) return { ok: false, error: 'ต้องเลือกธุรกิจ (' + allowed.join(' / ') + ') — ถ้าไม่เห็นปุ่มให้ปิดหน้าแล้วเปิดใหม่' };
  }
  const sh = ss.getSheetByName(isBuy ? TAB_BUY : TAB_EXP);
  const d = parseDate_(r.date);
  const total = Number(r.total) || 0;
  const hasVat = !!r.hasVat;
  const invNo = String(r.invoiceNo || '').trim();

  // ซื้อ: ใบกำกับตัวจริงมาทีหลัง → ถ้าเลขที่เดิมมีอยู่แล้ว ไม่ลงซ้ำ แค่ติ๊ก Q "ใบกำกับตัวจริงรับแล้ว" + เก็บรูปตัวจริง
  if (isBuy && r.docType === 'original' && invNo) {
    const last = sh.getLastRow();
    if (last >= 2) {
      const inv = sh.getRange(2, 10, last - 1, 1).getValues().map(x => String(x[0]).trim().toUpperCase());
      const i = inv.indexOf(invNo.toUpperCase());
      if (i >= 0) {
        const row = i + 2;
        let url = '';
        if (r.image) {
          const ym = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM'), ymd = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd');
          const folder = getOrCreate_(getOrCreate_(DriveApp.getFolderById(FOLDER_ID), ym), SUB_VAT);
          url = folder.createFile(Utilities.newBlob(Utilities.base64Decode(r.image), r.mime || 'image/jpeg', ymd + '_ต้นฉบับ_' + invNo.replace(/[\\/:*?"<>|]/g, '') + '.jpg')).getUrl();
        }
        setCheckbox_(sh.getRange(row, 17), true);
        sh.getRange(row, 18).setValue(d).setNumberFormat('yyyy-mm-dd');   // R วันที่ใบกำกับ
        const note = sh.getRange(row, 13).getValue();
        sh.getRange(row, 13).setValue([note, 'ต้นฉบับใบกำกับรับแล้ว ' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'd/M') + (url ? ' ' + url : '')].filter(Boolean).join(' | '));
        return { ok: true, markedOriginal: true, row: row, tab: sh.getName(), photoUrl: url };
      }
    }
  }

  // กันบันทึกซ้ำ (ปฏิเสธ ไม่ถาม): 1) เลขที่ใบกำกับซ้ำในแท็บไหนก็ได้  2) วันที่+ผู้ขาย+ยอด เท่ากัน
  const dup = findDuplicate_(ss, invNo, d, r.vendor, total);
  if (dup) return { ok: false, dup: true, where: dup };

  // 1) เก็บรูป
  let photoUrl = '';
  if (r.image) {
    const ym = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM');
    const ymd = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd');
    const folder = getOrCreate_(getOrCreate_(DriveApp.getFolderById(FOLDER_ID), ym), hasVat ? SUB_VAT : SUB_OTHER);
    const safe = s => String(s || '').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 40);
    const name = ymd + '_' + (safe(r.vendor) || 'receipt') + '_' + total.toFixed(2) + (invNo ? '_' + safe(invNo) : '') + '.jpg';
    const blob = Utilities.newBlob(Utilities.base64Decode(r.image), r.mime || 'image/jpeg', name);
    const file = folder.createFile(blob);
    photoUrl = file.getUrl();
  }

  // 2) เขียนแถว (ข้ามคอลัมน์สูตร)
  const row = nextRow_(sh);
  const note = [r.note, r.by ? 'จดผ่านไลน์: ' + r.by : ''].filter(Boolean).join(' | ');
  if (isBuy) {
    // A วันที่ B ธุรกิจ C ซัพพลายเออร์ D สินค้า E จำนวน F ยอดรวม G มีใบกำกับ | H,I สูตร | J เลขใบกำกับ K ขนส่งเข้า L อ้างอิงออเดอร์ M หมายเหตุ N รูป O เลขผู้เสียภาษี P ซื้อจาก Q ใบกำกับตัวจริงรับแล้ว
    sh.getRange(row, 1, 1, 7).setValues([[d, r.business || 'YANG Haus', r.vendor || '', r.items || '', Number(r.qty) || '', total, hasVat]]);
    const gotOriginal = r.docType === 'original' || !hasVat;
    sh.getRange(row, 10, 1, 8).setValues([[invNo, Number(r.shipIn) || '', r.orderRef || '', [note, (hasVat && !gotOriginal) ? 'รอใบกำกับตัวจริง' : ''].filter(Boolean).join(' | '), photoUrl, r.taxId || '', r.source || '', gotOriginal]]);
    setCheckbox_(sh.getRange(row, 7), hasVat);        // G
    setCheckbox_(sh.getRange(row, 17), gotOriginal);  // Q
    if (r.docType === 'original' && hasVat) sh.getRange(row, 18).setValue(d).setNumberFormat('yyyy-mm-dd');   // R วันที่ใบกำกับ = วันที่ในใบ
  } else {
    // A วันที่ B ธุรกิจ C ประเภท D รายละเอียด E ยอด F มีใบกำกับ | G,H สูตร | I ผู้ขาย J อ้างอิงออเดอร์ K หมายเหตุ L เลขใบกำกับ M เลขผู้เสียภาษี N รูป
    sh.getRange(row, 1, 1, 6).setValues([[d, r.business || 'YANG Haus', r.category || 'อื่นๆ', r.items || '', total, hasVat]]);
    sh.getRange(row, 9, 1, 7).setValues([[r.vendor || '', r.orderRef || '', note, invNo, r.taxId || '', photoUrl, r.source || '']]);
    setCheckbox_(sh.getRange(row, 6), hasVat);        // F
  }
  sh.getRange(row, 1).setNumberFormat('yyyy-mm-dd');
  if (invNo) sh.getRange(row, isBuy ? 10 : 12).setNumberFormat('@');
  if (r.taxId) sh.getRange(row, isBuy ? 15 : 13).setNumberFormat('@');

  return { ok: true, row: row, tab: sh.getName(), photoUrl: photoUrl, vat: hasVat ? +(total - total / 1.07).toFixed(2) : 0 };
}

/* ---------- ซื้อ: ใบส่งของที่ยังรอใบกำกับตัวจริง (Q = FALSE, G = TRUE) ---------- */
/* ชื่อซัพพลายเออร์บนใบ (JSM / JST / สาขา / ชื่อเต็ม) → ชื่อหลัก ตาม ตั้งค่า!O:P (ไม่พบ = คืนชื่อเดิม) */
function vendorCanon_(name) {
  const norm = x => String(x || '').replace(/\s+/g, '').toLowerCase();
  const n = norm(name);
  if (!n) return '';
  const cache = CacheService.getScriptCache();
  let map = cache.get('vendor_alias');
  if (map) map = JSON.parse(map);
  else {
    const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB_CFG);
    map = {};
    sh.getRange(5, 15, 60, 2).getValues().forEach(r => { if (r[0] && r[1]) map[norm(r[0])] = String(r[1]).trim(); });
    cache.put('vendor_alias', JSON.stringify(map), 600);
  }
  if (map[n]) return map[n];
  for (const k in map) if (n.indexOf(k) >= 0 || k.indexOf(n) >= 0) return map[k];   // "บจก.เจสตาร์ไทร์ (JSM)" vs "JSM"
  return String(name || '').trim();
}

function buyPending_(vendor) {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB_BUY);
  const last = sh.getLastRow();
  if (last < 2) return { ok: true, items: [] };
  const v = sh.getRange(2, 1, last - 1, 17).getValues();
  const norm = x => String(x || '').replace(/\s+/g, '').toLowerCase();
  const want = vendorCanon_(vendor);
  const items = [];
  v.forEach((row, i) => {
    if (!row[0] || row[6] !== true || row[16] === true) return;
    const have = vendorCanon_(row[2]);
    const sameVendor = !vendor || norm(have) === norm(want) || norm(row[2]).indexOf(norm(vendor).slice(0, 6)) >= 0 || norm(vendor).indexOf(norm(row[2]).slice(0, 6)) >= 0;
    items.push({ row: i + 2, date: row[0] instanceof Date ? Utilities.formatDate(row[0], 'Asia/Bangkok', 'yyyy-MM-dd') : String(row[0]),
      vendor: row[2], items: row[3], total: Number(row[5]) || 0, docNo: String(row[9] || ''), sameVendor: sameVendor });
  });
  items.sort((a, b) => (b.sameVendor - a.sameVendor) || (a.date < b.date ? -1 : 1));
  return { ok: true, items: items };
}

/* จับคู่ใบกำกับตัวจริง 1 ใบ กับใบส่งของหลายแถว: ใส่เลขใบกำกับ + ติ๊ก Q + เก็บรูป */
function buyMatch_(r) {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB_BUY);
  const invNo = String(r.invoiceNo || '').trim();
  if (!invNo) return { ok: false, error: 'ต้องมีเลขที่ใบกำกับ' };
  const rows = (r.rows || []).map(Number).filter(Boolean);
  if (!rows.length) return { ok: false, error: 'ยังไม่ได้เลือกใบส่งของ' };
  let url = '';
  if (r.image) {
    const d = parseDate_(r.date);
    const ym = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM'), ymd = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd');
    const folder = getOrCreate_(getOrCreate_(DriveApp.getFolderById(FOLDER_ID), ym), SUB_VAT);
    url = folder.createFile(Utilities.newBlob(Utilities.base64Decode(r.image), r.mime || 'image/jpeg', ymd + '_ต้นฉบับ_' + invNo.replace(/[\\/:*?"<>|]/g, '') + '.jpg')).getUrl();
  }
  let sum = 0;
  rows.forEach(row => {
    const cur = sh.getRange(row, 1, 1, 17).getValues()[0];
    if (!cur[0] || cur[16] === true) return;
    sum += Number(cur[5]) || 0;
    const oldNo = String(cur[9] || '');
    sh.getRange(row, 10).setValue(invNo).setNumberFormat('@');
    if (r.taxId) sh.getRange(row, 15).setValue(String(r.taxId)).setNumberFormat('@');
    // วันที่ใบกำกับ → คอลัมน์ R (ภาษีซื้อเข้าเดือนตามใบกำกับ) — ไม่ทับ A ซึ่งเป็นวันรับของ (ต้นทุน/กำไรอยู่เดือนที่รับของ)
    // เช่น ป.รุ่งเรือง ส่งของ ต.ค. แต่สรุปยอด/ออกใบกำกับ พ.ย. → A = ต.ค., R = พ.ย.
    if (r.invoiceDate) { sh.getRange(row, 18).setValue(new Date(r.invoiceDate + 'T00:00:00+07:00')).setNumberFormat('yyyy-mm-dd'); }
    setCheckbox_(sh.getRange(row, 17), true);
    sh.getRange(row, 13).setValue([String(cur[12] || ''), (oldNo && oldNo !== invNo ? 'ใบส่งของ ' + oldNo : ''), 'ต้นฉบับใบกำกับรับแล้ว ' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'd/M') + (url ? ' ' + url : '')].filter(Boolean).join(' | '));
  });
  return { ok: true, count: rows.length, sum: sum, invoiceTotal: Number(r.total) || 0, diff: +(sum - (Number(r.total) || 0)).toFixed(2), photoUrl: url };
}

/* ---------- สิทธิ์ ----------
   ตัวตน: session (ออกให้ตอน whoami อยู่ได้ 6 ชม.) หรือ ID token ของ LINE (ตรวจกับ LINE จำผลไว้ไม่เกิน 10 นาที)
   บทบาท: COD_ADMINS หรือแท็บ ผู้ใช้ = ผู้ดูแล → ผู้ดูแล · แท็บ ผู้ใช้ = พนักงาน → พนักงาน · ไม่มีในแท็บ → เพิ่มแถว รออนุมัติ */
function verifyLine_(idToken) {
  const cid = PropertiesService.getScriptProperties().getProperty('LINE_CHANNEL_ID');
  if (!idToken || !cid) return null;
  const cache = CacheService.getScriptCache();
  const key = 'v:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, cid + '|' + idToken));
  const hit = cache.get(key);
  if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  const res = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'post', payload: { id_token: idToken, client_id: cid }, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return null;
  const j = JSON.parse(res.getContentText());
  if (!j.sub) return null;
  const u = { userId: j.sub, name: j.name || '' };
  const left = j.exp ? Math.floor(Number(j.exp) - Date.now() / 1000) - 5 : 300;
  if (left > 10) { try { cache.put(key, JSON.stringify(u), Math.min(600, left)); } catch (e) {} }
  return u;
}
function identify_(req) {
  const sess = String(req.sess || '');
  if (/^[\w-]{40,100}$/.test(sess)) {
    const hit = CacheService.getScriptCache().get('s:' + sess);
    if (hit) { try { const u = JSON.parse(hit); if (u && u.userId) return u; } catch (e) {} }
  }
  return verifyLine_(req.idToken);
}
function newSess_(u) {
  const sess = Utilities.getUuid() + Utilities.getUuid();
  try { CacheService.getScriptCache().put('s:' + sess, JSON.stringify({ userId: u.userId, name: u.name }), SESS_SEC); } catch (e) { return ''; }
  return sess;
}
function adminIds_() {
  return (PropertiesService.getScriptProperties().getProperty('COD_ADMINS') || '').split(/[,\s]+/).filter(Boolean);
}
function isAdmin_(userId) { return adminIds_().indexOf(userId) >= 0; }
function userSheet_(ss) {
  let sh = ss.getSheetByName(TAB_USER);
  if (!sh) {
    sh = ss.insertSheet(TAB_USER);
    sh.getRange(1, 1, 1, 5).setValues([['userId', 'ชื่อ LINE', 'บทบาท', 'วันที่ขอ', 'หมายเหตุ']]).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('@'); sh.setFrozenRows(1);
    sh.getRange('F1').setValue('อนุมัติเบิก').setFontWeight('bold');
    sh.getRange('G1').setValue('บทบาท: ผู้ดูแล = ใช้ได้ทุกอย่าง · พนักงาน = ส่ง COD + ตั้งเบิก · รออนุมัติ / ปิด = ใช้ไม่ได้ · คอลัมน์ B แก้เป็นชื่อเล่นได้ ระบบจะใช้ชื่อนี้ · คอลัมน์ F = เฉพาะเจ้าของ → ผู้ดูแลคนนี้อนุมัติเบิกได้เฉพาะใบของเจ้าของ');
  }
  return sh;
}
function users_(sh) {
  const last = sh.getLastRow(), out = {};
  if (last < 2) return out;
  sh.getRange(2, 1, last - 1, 6).getValues().forEach(function (r) {
    const id = String(r[0] || '').trim();
    if (id) out[id] = { name: String(r[1] || ''), role: String(r[2] || '').trim(), approve: String(r[5] || '').trim() };   // F = อนุมัติเบิก
  });
  return out;
}
function roleOf_(u) {
  const sh = userSheet_(SpreadsheetApp.openById(SHEET_ID));
  const all = users_(sh);
  // ชื่อในแท็บ ผู้ใช้ คอลัมน์ B แก้เป็นชื่อเล่นได้ → ใช้ชื่อนี้แทนชื่อ LINE ในทุกที่ (ผู้เบิก / จดผ่านไลน์)
  if (all[u.userId] && all[u.userId].name) u.name = all[u.userId].name;
  if (isAdmin_(u.userId)) return ROLE_ADMIN;
  if (all[u.userId]) return all[u.userId].role || ROLE_PENDING;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return ROLE_PENDING;
  try {
    const again = users_(sh);
    if (again[u.userId]) return again[u.userId].role || ROLE_PENDING;
    const pending = Object.keys(again).filter(function (k) { return again[k].role === ROLE_PENDING; }).length;
    if (pending < MAX_PENDING) sh.appendRow([u.userId, u.name, ROLE_PENDING, new Date(), '']);
  } finally { lock.releaseLock(); }
  return ROLE_PENDING;
}
function noCid_() { return !PropertiesService.getScriptProperties().getProperty('LINE_CHANNEL_ID'); }
/* needAdmin = true → ต้องเป็นผู้ดูแล · false → พนักงานหรือผู้ดูแล */
function auth_(req, needAdmin) {
  const u = identify_(req);
  if (!u) return { ok: false, code: 'auth', error: noCid_() ? 'หลังบ้านยังไม่ได้ตั้ง LINE_CHANNEL_ID' : 'ยืนยันตัวตนกับ LINE ไม่ผ่าน — ปิดหน้านี้แล้วเปิดใหม่จากไลน์อีกครั้ง' };
  const role = roleOf_(u);
  const ok = role === ROLE_ADMIN || (!needAdmin && role === ROLE_STAFF);
  if (!ok) return { ok: false, code: 'role', role: role, userId: u.userId, name: u.name,
    error: role === ROLE_STAFF ? 'เมนูนี้ใช้ได้เฉพาะผู้ดูแล' : role === ROLE_OFF ? 'บัญชีนี้ถูกปิดสิทธิ์' : 'บัญชีนี้ยังไม่ได้รับสิทธิ์ รอผู้ดูแลเปิดให้ (userId ' + u.userId + ')' };
  return { ok: true, userId: u.userId, name: u.name, role: role, admin: role === ROLE_ADMIN };
}
function whoami_(req) {
  const u = identify_(req);
  if (!u) return { ok: true, userId: '', admin: false, role: '', note: noCid_() ? 'ยังไม่ได้ตั้ง LINE_CHANNEL_ID' : 'ตรวจ token ไม่ผ่าน' };
  const role = roleOf_(u);
  try { richMenuSync_(u.userId, role === ROLE_ADMIN); } catch (e) {}
  return { ok: true, userId: u.userId, name: u.name, role: role, admin: role === ROLE_ADMIN, staff: role === ROLE_STAFF, sess: newSess_(u) };
}

/* รายการ COD ที่ยังไม่ได้เงิน (L = FALSE) */
function codPending_() {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB_COD);
  const last = sh.getLastRow();
  if (last < 2) return { ok: true, items: [] };
  const v = sh.getRange(2, 1, last - 1, 12).getValues();
  const items = [];
  v.forEach((row, i) => {
    if (!row[2] || row[11] === true) return;
    items.push({ row: i + 2, date: row[0] instanceof Date ? Utilities.formatDate(row[0], 'Asia/Bangkok', 'yyyy-MM-dd') : String(row[0]),
      carrier: row[1], tracking: String(row[2]), customer: row[3], items: row[4], cod: Number(row[5]) || 0 });
  });
  items.sort((a, b) => a.date < b.date ? -1 : 1);
  return { ok: true, items: items, total: items.reduce((t, x) => t + x.cod, 0) };
}

/* รายการ COD ทั้งหมด (เลือกเดือน yyyy-MM หรือ '' = ทั้งหมด) + รายชื่อเดือนที่มี */
function codList_(month) {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB_COD);
  const last = sh.getLastRow();
  const fmt = (d, p) => d instanceof Date ? Utilities.formatDate(d, 'Asia/Bangkok', p) : '';
  const items = [], months = {};
  if (last >= 2) {
    const v = sh.getRange(2, 1, last - 1, 14).getValues();
    v.forEach((row, i) => {
      if (!row[2]) return;
      const ym = fmt(row[0], 'yyyy-MM'); months[ym] = true;
      if (month && ym !== month) return;
      items.push({ row: i + 2, date: fmt(row[0], 'd/M'), carrier: row[1], tracking: String(row[2]), customer: row[3], cod: Number(row[5]) || 0,
        paid: row[11] === true, paidDate: fmt(row[12], 'd/M'), paidAmt: Number(row[13]) || 0, sortKey: fmt(row[0], 'yyyy-MM-dd') });
    });
  }
  items.sort((a, b) => a.sortKey < b.sortKey ? 1 : -1);
  const total = items.reduce((t, x) => t + x.cod, 0), paid = items.filter(x => x.paid);
  return { ok: true, items: items, months: Object.keys(months).sort().reverse(), total: total, paidCount: paid.length, paidSum: paid.reduce((t, x) => t + x.paidAmt, 0), pendingSum: items.filter(x => !x.paid).reduce((t, x) => t + x.cod, 0) };
}

/* ---------- Dashboard รายจ่ายรายเดือน (เฉพาะ COD_ADMINS) — อ่านอย่างเดียว ไม่แก้ชีท ---------- */
function dash_(month, biz) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const fmt = (d, p) => d instanceof Date ? Utilities.formatDate(d, 'Asia/Bangkok', p) : '';
  const num = x => Number(x) || 0;
  const months = {};
  const now = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM');
  month = month || now;

  // ซื้อ: A วันที่ C ซัพพลายเออร์ D สินค้า E จำนวน F ยอดรวม G มีใบกำกับ I VAT J เลขใบกำกับ K ขนส่งเข้า M หมายเหตุ N รูป Q ตัวจริงรับแล้ว
  const buy = { rows: [], total: 0, vat: 0, qty: 0, shipIn: 0, byVendor: {}, pendingOriginal: 0 };
  // กรองธุรกิจ: biz = 'YANG Haus' | 'ปริ้นเตอร์' | 'ส่วนกลาง' | '' (รวมทุกธุรกิจ) · ไม่ส่งมา (หน้าเก่า) = YANG Haus เหมือนเดิม
  biz = biz === undefined || biz === null ? 'YANG Haus' : String(biz);
  const isYH = b => !biz || (biz === 'YANG Haus' ? /yang\s*haus|ยางเฮ้าส์/i.test(String(b || '')) : String(b || '').trim() === biz);
  const sb = ss.getSheetByName(TAB_BUY);
  if (sb.getLastRow() >= 2) {
    sb.getRange(2, 1, sb.getLastRow() - 1, 17).getValues().forEach((r, i) => {
      if (!r[0] || !num(r[5]) || !isYH(r[1])) return;
      const ym = fmt(r[0], 'yyyy-MM'); months[ym] = true;
      if (ym !== month) return;
      const waiting = r[6] === true && r[16] !== true;
      const v = String(r[2] || '(ไม่ระบุ)');
      buy.rows.push({ row: i + 2, date: fmt(r[0], 'd/M'), vendor: v, items: r[3], qty: num(r[4]), total: num(r[5]), vat: num(r[8]), hasVat: r[6] === true,
        invNo: String(r[9] || ''), shipIn: num(r[10]), waiting: waiting, photo: String(r[13] || '') });
      buy.total += num(r[5]); buy.vat += num(r[8]); buy.qty += num(r[4]); buy.shipIn += num(r[10]);
      buy.byVendor[v] = (buy.byVendor[v] || 0) + num(r[5]);
      if (waiting) buy.pendingOriginal++;
    });
  }

  // ค่าใช้จ่าย: A วันที่ C ประเภท D รายละเอียด E ยอด F มีใบกำกับ H VAT I ผู้ขาย N รูป
  const exp = { rows: [], total: 0, vat: 0, byCat: {} };
  const se = ss.getSheetByName(TAB_EXP);
  if (se.getLastRow() >= 2) {
    se.getRange(2, 1, se.getLastRow() - 1, 14).getValues().forEach((r, i) => {
      if (!r[0] || !num(r[4]) || !isYH(r[1])) return;
      const ym = fmt(r[0], 'yyyy-MM'); months[ym] = true;
      if (ym !== month) return;
      if (/^COD\b/.test(String(r[10] || ''))) return;   // แถวค่าส่ง COD ที่ระบบลงเอง → ไปรวมในส่วน "ค่าส่ง+ค่าธรรมเนียม COD" (อ่านจากแท็บ COD) กันนับซ้ำ
      const c = String(r[2] || 'อื่นๆ');
      exp.rows.push({ row: i + 2, date: fmt(r[0], 'd/M'), cat: c, detail: r[3], total: num(r[4]), vat: num(r[7]), hasVat: r[5] === true, vendor: r[8], photo: String(r[13] || '') });
      exp.total += num(r[4]); exp.vat += num(r[7]);
      exp.byCat[c] = (exp.byCat[c] || 0) + num(r[4]);
    });
  }

  // รายรับที่จดผ่านไลน์ (แท็บ ขาย): A วันที่ C ช่องทาง D เลขออเดอร์ E ลูกค้า F สินค้า G จำนวน H ยอด M เงินเข้าจริง S รับเงินแล้ว T หมายเหตุ
  // แยก 3 กลุ่ม: cod (หมายเหตุขึ้นต้น COD) / ws (ช่องทาง ขายส่ง) / other (Facebook/LINE โอน) — ไม่นับแพลตฟอร์ม (Shopee/TikTok/Lazada ลงวันที่ 7 เป็นระบบแยก)
  const PLATFORM = /shopee|tiktok|lazada/i;
  const inc = { rows: [], total: 0, paid: 0, qty: 0, groups: { cod: { total: 0, paid: 0, count: 0 }, ws: { total: 0, paid: 0, count: 0 }, other: { total: 0, paid: 0, count: 0 } }, byCustomer: {} };
  const si = ss.getSheetByName(TAB_SALE);
  if (si && si.getLastRow() >= 2) {
    si.getRange(2, 1, si.getLastRow() - 1, 20).getValues().forEach((r, i) => {
      if (!r[0] || !num(r[7]) || !isYH(r[1])) return;
      const ch = String(r[2] || '');
      if (PLATFORM.test(ch)) return;
      const ym = fmt(r[0], 'yyyy-MM'); months[ym] = true;
      if (ym !== month) return;
      const note = String(r[19] || '');
      const g = /^COD\b/i.test(note) ? 'cod' : /ขายส่ง/.test(ch) ? 'ws' : 'other';
      const paid = r[18] === true, amt = num(r[7]), got = num(r[12]);
      const cust = String(r[4] || '(ไม่ระบุ)');
      inc.rows.push({ row: i + 2, date: fmt(r[0], 'd/M'), group: g, channel: ch, ref: String(r[3] || ''), customer: cust, items: r[5], qty: num(r[6]), amount: amt, paid: paid, got: got });
      inc.total += amt; inc.qty += num(r[6]); if (paid) inc.paid += (got || amt);
      inc.groups[g].total += amt; inc.groups[g].count++; if (paid) inc.groups[g].paid += (got || amt);
      inc.byCustomer[cust] = (inc.byCustomer[cust] || 0) + amt;
    });
  }

  // COD: ใช้ codList_ (เดือนที่ส่ง) + ค้างรับทั้งหมดทุกเดือน — COD มีแต่ของ YANG Haus → ธุรกิจอื่นแสดง 0
  const codOnly = !biz || biz === 'YANG Haus';
  const cod = codOnly ? codList_(month) : { items: [], months: [], total: 0, paidCount: 0, paidSum: 0, pendingSum: 0 };
  cod.months.forEach(m => months[m] = true);
  const pendAll = codOnly ? codPending_() : { items: [], total: 0 };

  // ค่าส่ง + ค่าธรรมเนียม COD (รายจ่าย) จากแท็บ COD: A วันที่ B ขนส่ง C เลขพัสดุ D ลูกค้า G ค่าส่ง H COD fee I VAT Q หมายเหตุ (จ่ายต้นทาง / ขนส่งหัก)
  const codCost = { rows: [], freight: 0, fee: 0, vat: 0, total: 0, paidNow: 0, deducted: 0, byCarrier: {} };
  const sc = ss.getSheetByName(TAB_COD);
  if (codOnly && sc.getLastRow() >= 2) {
    sc.getRange(2, 1, sc.getLastRow() - 1, 17).getValues().forEach((r, i) => {
      if (!r[0] || !r[2]) return;
      if (fmt(r[0], 'yyyy-MM') !== month) return;
      const f = num(r[6]), fee = num(r[7]), v = num(r[8]), t = f + fee + v;
      if (!t) return;
      const upfront = /จ่ายค่าส่งต้นทาง/.test(String(r[16] || ''));
      const car = String(r[1] || '(ไม่ระบุ)');
      codCost.rows.push({ row: i + 2, date: fmt(r[0], 'd/M'), carrier: car, tracking: String(r[2]), customer: r[3], freight: f, fee: fee, vat: v, total: t, upfront: upfront });
      codCost.freight += f; codCost.fee += fee; codCost.vat += v; codCost.total += t;
      if (upfront) codCost.paidNow += t; else codCost.deducted += t;
      codCost.byCarrier[car] = (codCost.byCarrier[car] || 0) + t;
    });
  }

  const sortRows = a => a.sort((x, y) => x.row < y.row ? 1 : -1);
  sortRows(buy.rows); sortRows(exp.rows); sortRows(inc.rows); sortRows(codCost.rows);
  const top = o => Object.keys(o).map(k => ({ name: k, total: o[k] })).sort((a, b) => b.total - a.total);
  return { ok: true, month: month, biz: biz, months: Object.keys(months).sort().reverse(),
    inc: { rows: inc.rows, total: inc.total, paid: inc.paid, qty: inc.qty, count: inc.rows.length, groups: inc.groups, byCustomer: top(inc.byCustomer).slice(0, 8) },
    buy: { rows: buy.rows, total: buy.total, vat: buy.vat, qty: buy.qty, shipIn: buy.shipIn, count: buy.rows.length, byVendor: top(buy.byVendor), pendingOriginal: buy.pendingOriginal },
    exp: { rows: exp.rows, total: exp.total, vat: exp.vat, count: exp.rows.length, byCat: top(exp.byCat) },
    codCost: { rows: codCost.rows, freight: codCost.freight, fee: codCost.fee, vat: codCost.vat, total: codCost.total, paidNow: codCost.paidNow, deducted: codCost.deducted, count: codCost.rows.length, byCarrier: top(codCost.byCarrier) },
    cod: { items: cod.items, total: cod.total, paidCount: cod.paidCount, paidSum: cod.paidSum, pendingSum: cod.pendingSum, count: cod.items.length,
      pendingAllSum: pendAll.total || 0, pendingAllCount: (pendAll.items || []).length } };
}

/* ติ๊กเงินเข้า: items = [{row, tracking, amount, date}] */
function codPaid_(items, by) {
  const sh = SpreadsheetApp.openById(SHEET_ID).getSheetByName(TAB_COD);
  let n = 0, sum = 0; const skipped = [];
  (items || []).forEach(it => {
    const row = Number(it.row);
    const cur = sh.getRange(row, 3).getValue();
    if (String(cur).trim() !== String(it.tracking).trim()) { skipped.push(it.tracking); return; }   // แถวเลื่อน → ไม่แตะ
    const d = it.date ? new Date(it.date + 'T00:00:00+07:00') : new Date();
    sh.getRange(row, 12, 1, 3).setValues([[true, d, Number(it.amount) || 0]]);
    sh.getRange(row, 13).setNumberFormat('yyyy-mm-dd');
    if (by) { const q = sh.getRange(row, 17); q.setValue([q.getValue(), 'เงินเข้า: ' + by].filter(Boolean).join(' | ')); }
    n++; sum += Number(it.amount) || 0;
  });
  return { ok: true, count: n, sum: sum, skipped: skipped };
}

/* COD: 1 ใบ → แถว COD + แถวขาย (ผูกด้วยเลขพัสดุ) + แถวค่าส่งในค่าใช้จ่าย (ถ้าจ่ายต้นทาง) */
function scrubCustomer_(r) {
  const ph = String(r.phone || '').replace(/\D/g, '');
  if (OUR_PHONES.indexOf(ph) >= 0) r.phone = '';
  const nm = String(r.customer || '').toLowerCase();
  if (nm && OUR_NAMES.some(x => nm.indexOf(x) >= 0)) r.customer = '';
  return r;
}

function saveCod_(ss, r) {
  scrubCustomer_(r);
  const tracking = String(r.tracking || '').trim();
  if (!tracking) return { ok: false, error: 'ต้องมีเลขพัสดุ' };
  const d = parseDate_(r.date);
  const cod = Number(r.codAmount) || 0, freight = Number(r.freight) || 0, codFee = Number(r.codFee) || 0, vat = Number(r.vat) || 0;
  const paidNow = !!r.paidNow;
  const hasVat = !!r.hasVat;
  const shCod = ss.getSheetByName(TAB_COD);

  // กันซ้ำด้วยเลขพัสดุ
  const lastC = shCod.getLastRow();
  if (lastC >= 2) {
    const have = shCod.getRange(2, 3, lastC - 1, 1).getValues().map(x => String(x[0]).trim().toUpperCase());
    const i = have.indexOf(tracking.toUpperCase());
    if (i >= 0) return { ok: false, dup: true, where: TAB_COD + ' แถว ' + (i + 2) + ' (เลขพัสดุ ' + tracking + ')' };
  }

  // รูป (1 = ใบปะหน้า, 2 = ใบเสร็จขนส่ง)
  let photoUrl = '';
  if (r.image || r.image2) {
    const ym = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM'), ymd = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd');
    const folder = getOrCreate_(getOrCreate_(DriveApp.getFolderById(FOLDER_ID), ym), hasVat ? SUB_VAT : SUB_OTHER);
    const base = ymd + '_COD_' + (r.carrier || '') + '_' + tracking;
    const urls = [];
    if (r.image) urls.push(folder.createFile(Utilities.newBlob(Utilities.base64Decode(r.image), r.mime || 'image/jpeg', base + '_ใบปะหน้า.jpg')).getUrl());
    if (r.image2) urls.push(folder.createFile(Utilities.newBlob(Utilities.base64Decode(r.image2), r.mime || 'image/jpeg', base + '_ใบเสร็จขนส่ง.jpg')).getUrl());
    photoUrl = urls.join(' | ');
  }
  const by = r.by ? 'จดผ่านไลน์: ' + r.by : '';

  // 1) แถว COD: A วันที่ B ขนส่ง C เลขพัสดุ D ลูกค้า E สินค้า F ยอดCOD G ค่าส่ง H COD fee I VAT | J สูตร | K อ้างอิง L เงินเข้า M วันที่เงินเข้า N ยอดโอน | O สูตร | P รูป Q หมายเหตุ R ผู้บันทึก
  const rowC = nextRow_(shCod);
  shCod.getRange(rowC, 1, 1, 9).setValues([[d, r.carrier || '', tracking, r.customer || '', r.items || '', cod, freight, codFee, vat]]);
  shCod.getRange(rowC, 11, 1, 4).setValues([[r.orderRef || '', false, '', '']]);
  shCod.getRange(rowC, 16, 1, 5).setValues([[photoUrl, [paidNow ? 'จ่ายค่าส่งต้นทาง' : 'ขนส่งหักค่าส่งจากยอด COD', r.note].filter(Boolean).join(' | '), r.by || '', String(r.phone || '').replace(/\D/g, ''), r.province || '']]);
  if (r.phone) shCod.getRange(rowC, 19).setNumberFormat('@');
  shCod.getRange(rowC, 1).setNumberFormat('yyyy-mm-dd');
  shCod.getRange(rowC, 3).setNumberFormat('@');

  // 2) แถวขาย (เฉพาะที่มียอด COD): D = เลขพัสดุ, M/S ดึงจากแท็บ COD อัตโนมัติ
  let rowS = 0;
  if (cod > 0) {
    const shS = ss.getSheetByName(TAB_SALE);
    rowS = nextRow_(shS);
    const m = "IFERROR(MATCH($D" + rowS + ",COD!$C:$C,0),0)";
    shS.getRange(rowS, 1, 1, 9).setValues([[d, r.business || 'YANG Haus', r.channel || 'Facebook', tracking, r.customer || '', r.items || '', Number(r.qty) || '', cod, 'ไม่ออก']]);
    shS.getRange(rowS, 13).setFormula('=IF(' + m + '>0,IF(INDEX(COD!$L:$L,' + m + ')=TRUE,INDEX(COD!$N:$N,' + m + '),""),"")');
    shS.getRange(rowS, 15).setValue(0);
    shS.getRange(rowS, 19).setFormula('=IF(' + m + '>0,INDEX(COD!$L:$L,' + m + ')=TRUE,FALSE)');
    shS.getRange(rowS, 20, 1, 3).setValues([[['COD ' + (r.carrier || '') + ' ' + tracking, by].filter(Boolean).join(' | '), String(r.phone || '').replace(/\D/g, ''), r.province || '']]);
    shS.getRange(rowS, 1).setNumberFormat('yyyy-mm-dd');
    shS.getRange(rowS, 4).setNumberFormat('@'); shS.getRange(rowS, 21).setNumberFormat('@');
  }

  // 3) แถวค่าส่งในค่าใช้จ่าย (เฉพาะจ่ายเงินสดต้นทาง) ผูกเลขพัสดุ → ไปโผล่ในกำไรต่อออเดอร์
  let rowE = 0;
  const paid = paidNow ? (Number(r.totalPaid) || (freight + codFee + vat)) : 0;
  if (paid > 0) {
    const shE = ss.getSheetByName(TAB_EXP);
    rowE = nextRow_(shE);
    shE.getRange(rowE, 1, 1, 6).setValues([[d, r.business || 'YANG Haus', CAT_SHIP, 'ค่าส่ง COD ' + (r.carrier || '') + ' ' + tracking + (r.customer ? ' → ' + r.customer : ''), paid, hasVat]]);
    shE.getRange(rowE, 9, 1, 6).setValues([[r.carrier || '', tracking, ['COD', by].filter(Boolean).join(' | '), r.receiptNo || '', r.taxId || '', photoUrl]]);
    shE.getRange(rowE, 1).setNumberFormat('yyyy-mm-dd');
  }
  return { ok: true, tab: TAB_COD, row: rowC, saleRow: rowS, expRow: rowE, paid: paid, photoUrl: photoUrl };
}

/* ขาย (โอน/ขายส่ง/Facebook ที่ไม่ใช่ COD): 1 ใบ → แถวขาย (+ รูปสลิป/แชทใน Drive/ภาษีขาย) */
function saveSale_(ss, r) {
  scrubCustomer_(r);
  const d = parseDate_(r.date);
  const amount = Number(r.amount) || 0;
  if (!amount) return { ok: false, error: 'ต้องมียอดขาย' };
  const shS = ss.getSheetByName(TAB_SALE);
  const ymd = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd');
  // เลขอ้างอิงขาย: ใช้ ref ที่ให้มา ไม่งั้นสร้าง FB-YYYYMMDD-NNN
  let ref = String(r.ref || '').trim();
  const lastS = shS.getLastRow();
  const refs = lastS >= 2 ? shS.getRange(2, 4, lastS - 1, 1).getValues().map(x => String(x[0]).trim()) : [];
  if (!ref) {
    const base = (r.channel === 'ขายส่ง' ? 'WS-' : r.channel === 'LINE' ? 'LN-' : 'FB-') + ymd.replace(/-/g, '');
    let n = 1; while (refs.indexOf(base + '-' + String(n).padStart(3, '0')) >= 0) n++;
    ref = base + '-' + String(n).padStart(3, '0');
  } else if (refs.indexOf(ref) >= 0) {
    return { ok: false, dup: true, where: TAB_SALE + ' แถว ' + (refs.indexOf(ref) + 2) + ' (เลขอ้างอิง ' + ref + ')' };
  }
  // กันซ้ำ: วันที่ + ลูกค้า + ยอด
  if (lastS >= 2) {
    const v = shS.getRange(2, 1, lastS - 1, 8).getValues();
    for (let i = 0; i < v.length; i++) {
      const rd = v[i][0] instanceof Date ? Utilities.formatDate(v[i][0], 'Asia/Bangkok', 'yyyy-MM-dd') : String(v[i][0]);
      if (rd === ymd && String(v[i][4]).trim() === String(r.customer || '').trim() && Math.abs(Number(v[i][7]) - amount) < 0.005)
        return { ok: false, dup: true, where: TAB_SALE + ' แถว ' + (i + 2) + ' (วันที่/ลูกค้า/ยอด เท่ากัน)' };
    }
  }
  let photoUrl = '';
  if (r.image) {
    const ym = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM');
    const folder = getOrCreate_(getOrCreate_(DriveApp.getFolderById(FOLDER_ID), ym), 'ภาษีขาย');
    const safe = x => String(x || '').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 40);
    photoUrl = folder.createFile(Utilities.newBlob(Utilities.base64Decode(r.image), r.mime || 'image/jpeg', ymd + '_ขาย_' + (safe(r.customer) || 'ลูกค้า') + '_' + amount.toFixed(2) + '_' + safe(ref) + '.jpg')).getUrl();
  }
  const by = r.by ? 'จดผ่านไลน์: ' + r.by : '';
  const row = nextRow_(shS);
  const paid = !!r.paid;
  // A วันที่ B ธุรกิจ C ช่องทาง D เลขออเดอร์ E ลูกค้า F สินค้า G จำนวน H ยอด I ออกใบกำกับ | J,K สูตร | L เลขใบกำกับ M เงินเข้าจริง | N สูตร | O ขนส่งออก | P,Q,R สูตร | S รับเงินแล้ว T หมายเหตุ U เบอร์ V จังหวัด
  shS.getRange(row, 1, 1, 9).setValues([[d, r.business || 'YANG Haus', r.channel || 'Facebook', ref, r.customer || '', r.items || '', Number(r.qty) || '', amount, r.invoice || 'ไม่ออก']]);
  shS.getRange(row, 12, 1, 2).setValues([[r.invoiceNo || '', paid ? amount : '']]);
  shS.getRange(row, 15).setValue(Number(r.shipOut) || 0);
  shS.getRange(row, 19, 1, 4).setValues([[paid, [r.note, photoUrl ? 'รูป: ' + photoUrl : '', by].filter(Boolean).join(' | '), String(r.phone || '').replace(/\D/g, ''), r.province || '']]);
  shS.getRange(row, 1).setNumberFormat('yyyy-mm-dd'); shS.getRange(row, 4).setNumberFormat('@'); shS.getRange(row, 21).setNumberFormat('@');
  return { ok: true, tab: TAB_SALE, row: row, ref: ref, photoUrl: photoUrl };
}

function findDuplicate_(ss, invNo, d, vendor, total) {
  const ymd = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd');
  const norm = v => String(v || '').replace(/\s+/g, '').toLowerCase();
  const tabs = [
    { name: TAB_EXP, inv: 12, vendor: 9, total: 5 },   // ค่าใช้จ่าย: L, I, E
    { name: TAB_BUY, inv: 10, vendor: 3, total: 6 }    // ซื้อ: J, C, F
  ];
  for (const t of tabs) {
    const sh = ss.getSheetByName(t.name);
    const last = sh.getLastRow();
    if (last < 2) continue;
    const vals = sh.getRange(2, 1, last - 1, 12).getValues();
    for (let i = 0; i < vals.length; i++) {
      const row = vals[i];
      if (row[0] === '' || row[0] === null) continue;
      const rowInv = String(row[t.inv - 1] || '').trim();
      if (invNo && rowInv && norm(rowInv) === norm(invNo))
        return t.name + ' แถว ' + (i + 2) + ' (เลขที่ ' + rowInv + ')';
      const rowDate = row[0] instanceof Date ? Utilities.formatDate(row[0], 'Asia/Bangkok', 'yyyy-MM-dd') : String(row[0]);
      if (rowDate === ymd && Math.abs(Number(row[t.total - 1]) - total) < 0.005 && norm(row[t.vendor - 1]) === norm(vendor))
        return t.name + ' แถว ' + (i + 2) + ' (วันที่/ผู้ขาย/ยอด เท่ากัน)';
    }
  }
  return '';
}

/* ============================================================
   ตั้งเบิก / เบิกเงิน (รุ่น 2026-12-12) — ทุกคนที่ออกเงินตัวเองแทนบริษัท (พนักงาน + ผู้ดูแล) ส่งเบิกที่นี่
   3 ขั้น แยกกัน:  1) ส่งเบิก → รออนุมัติ   2) ผู้ดูแลอนุมัติ = ลงบัญชีเต็มยอดครั้งเดียว (แท็บ ค่าใช้จ่าย หรือ ซื้อ) → ค้างจ่ายคืน
                   3) บันทึกจ่ายคืน (ครั้งเดียวหรือทีละงวด กี่ครั้งก็ได้) → ครบแล้ว = จ่ายคืนครบ
   กติกา: อนุมัติใบเบิกของตัวเองไม่ได้ (ต้องเป็นผู้ดูแลอีกคน) · การจ่ายคืนไม่ลงบัญชีซ้ำ — เก็บเป็นแถวในแท็บ จ่ายคืน อย่างเดียว
   แท็บ ตั้งเบิก: A เลขที่ B วันที่ส่ง C ผู้เบิก D userId E วันที่ในใบเสร็จ F ร้าน G รายละเอียด H ยอด I รูปใบเสร็จ J สถานะ
     K ธุรกิจ L ประเภท M วิธีจ่าย(ครั้งล่าสุด) N สลิป(ครั้งล่าสุด) O วันที่จ่าย(ครั้งล่าสุด) P ผู้อนุมัติ Q เหตุผลตีกลับ R แถวที่ลงบัญชี S มีใบกำกับ
     T เลขใบกำกับ U เลขผู้เสียภาษี V หมายเหตุ W ชุดจ่าย(ครั้งล่าสุด) X จำนวนงวด Y จ่ายคืนแล้ว(บาท) Z ลงที่
   แท็บ จ่ายคืน: A ชุดจ่าย B วันที่จ่าย C ผู้รับ D userId E ยอด F วิธีจ่าย G สลิป H ใบเบิก (เลขที่:ยอด) I ผู้บันทึก J เวลาบันทึก
   ============================================================ */
const CLAIM_HEAD = ['เลขที่', 'วันที่ส่ง', 'ผู้เบิก', 'userId', 'วันที่ในใบเสร็จ', 'ร้าน', 'รายละเอียด', 'ยอด', 'รูปใบเสร็จ', 'สถานะ',
  'ธุรกิจ', 'ประเภท', 'วิธีจ่าย', 'สลิป', 'วันที่จ่าย', 'ผู้อนุมัติ', 'เหตุผลตีกลับ', 'แถวค่าใช้จ่าย', 'มีใบกำกับ', 'เลขใบกำกับ', 'เลขผู้เสียภาษี', 'หมายเหตุ', 'ชุดจ่าย',
  'จำนวนงวด', 'จ่ายคืนแล้ว', 'ลงที่'];
const REPAY_HEAD = ['ชุดจ่าย', 'วันที่จ่าย', 'ผู้รับ', 'userId', 'ยอด', 'วิธีจ่าย', 'สลิป', 'ใบเบิก (เลขที่:ยอด)', 'ผู้บันทึก', 'เวลาบันทึก'];
const MAX_INSTALLMENTS = 60;
/* สิทธิ์อนุมัติเบิก (Thipwon ตัดสิน 12 ธ.ค. 2026): ไม่มีใครอนุมัติใบของตัวเองได้ ·
   ผู้ดูแลที่แท็บ ผู้ใช้ คอลัมน์ F "อนุมัติเบิก" = เฉพาะเจ้าของ (คุณอ้อย) อนุมัติได้เฉพาะใบของผู้ดูแลที่ไม่ถูกจำกัด (Thipwon) ·
   ผู้ดูแลที่ไม่ถูกจำกัด อนุมัติได้ทุกใบยกเว้นของตัวเอง · คืน '' = อนุมัติได้ / 'own' / 'limited' */
const APPROVE_LIMITED = 'เฉพาะเจ้าของ';
function claimLock_(c, u, us) {
  if (c.userId && c.userId === u.userId) return 'own';
  const lim = function (id) { return !!(us[id] && us[id].approve === APPROVE_LIMITED); };
  if (!lim(u.userId)) return '';
  const fullAdmin = !!c.userId && (isAdmin_(c.userId) || (us[c.userId] && us[c.userId].role === ROLE_ADMIN)) && !lim(c.userId);
  return fullAdmin ? '' : 'limited';
}
const r2_ = n => Math.round((Number(n) || 0) * 100) / 100;
function claimSheet_(ss) {
  let sh = ss.getSheetByName(TAB_CLAIM);
  if (!sh) {
    sh = ss.insertSheet(TAB_CLAIM);
    sh.getRange(1, 1, 1, CLAIM_HEAD.length).setValues([CLAIM_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    ['A:A', 'D:D', 'T:T', 'U:U', 'W:W'].forEach(function (a) { sh.getRange(a).setNumberFormat('@'); });
    ['B:B', 'E:E', 'O:O'].forEach(function (a) { sh.getRange(a).setNumberFormat('yyyy-mm-dd'); });
    return sh;
  }
  // แท็บรุ่นเก่า (23 คอลัมน์หรือหัวไม่ครบ) → เติมหัวคอลัมน์ที่ยังว่าง ไม่แตะข้อมูลเดิม
  if (sh.getMaxColumns() < CLAIM_HEAD.length) sh.insertColumnsAfter(sh.getMaxColumns(), CLAIM_HEAD.length - sh.getMaxColumns());
  const head = sh.getRange(1, 1, 1, CLAIM_HEAD.length).getValues()[0];
  CLAIM_HEAD.forEach(function (h, i) { if (String(head[i] || '') === '') sh.getRange(1, i + 1).setValue(h).setFontWeight('bold'); });
  return sh;
}
function repaySheet_(ss) {
  let sh = ss.getSheetByName(TAB_REPAY);
  if (!sh) {
    sh = ss.insertSheet(TAB_REPAY);
    sh.getRange(1, 1, 1, REPAY_HEAD.length).setValues([REPAY_HEAD]).setFontWeight('bold');
    sh.setFrozenRows(1);
    ['A:A', 'D:D', 'H:H'].forEach(function (a) { sh.getRange(a).setNumberFormat('@'); });
    sh.getRange('B:B').setNumberFormat('yyyy-mm-dd');
  }
  return sh;
}
function claimRows_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, CLAIM_HEAD.length).getValues().map(function (r, i) {
    const dstr = function (v) { return v instanceof Date ? Utilities.formatDate(v, 'Asia/Bangkok', 'yyyy-MM-dd') : String(v || ''); };
    let status = String(r[9] || '').trim();
    if (status === CL_PAID_OLD) status = CL_PAID;                 // แถวรุ่นเก่า "จ่ายแล้ว" = จ่ายคืนครบ
    const total = Number(r[7]) || 0;
    const paidAmt = status === CL_PAID ? total : status === CL_DUE ? Math.min(total, r2_(r[24])) : 0;
    const inst = Math.min(MAX_INSTALLMENTS, Math.max(1, parseInt(r[23], 10) || 1));
    return { row: i + 2, id: String(r[0] || '').trim(), sent: dstr(r[1]), by: String(r[2] || ''), userId: String(r[3] || '').trim(), date: dstr(r[4]),
      vendor: String(r[5] || ''), items: String(r[6] || ''), total: total, photo: String(r[8] || ''), status: status,
      business: String(r[10] || ''), category: String(r[11] || ''), method: String(r[12] || ''), slip: String(r[13] || ''), paid: dstr(r[14]),
      approver: String(r[15] || ''), reason: String(r[16] || ''), ref: String(r[17] || ''), hasVat: r[18] === true || String(r[18]).toLowerCase() === 'true',
      invNo: String(r[19] || '').trim(), taxId: String(r[20] || '').trim(), note: String(r[21] || ''),
      inst: inst, paidAmt: paidAmt, due: status === CL_DUE ? r2_(total - paidAmt) : 0, target: String(r[25] || '') };
  }).filter(function (c) { return c.id; });
}
/* per = ยอดต่องวด · instPaid = จ่ายครบไปแล้วกี่งวด (ปัดลง) · mine = ใบของคนที่กำลังดู · lock = เหตุที่คนนี้อนุมัติใบนี้ไม่ได้ (ส่ง us มาเมื่อต้องการ) */
function claimPublic_(c, u, us) {
  const per = r2_(c.total / c.inst);
  return { id: c.id, sent: c.sent, by: c.by, date: c.date, vendor: c.vendor, items: c.items, total: c.total, photo: c.photo, status: c.status,
    category: c.category, method: c.method, paid: c.paid, reason: c.reason, hasVat: c.hasVat, invNo: c.invNo, note: c.note,
    approver: c.approver, ref: c.ref, inst: c.inst, per: per, paidAmt: c.paidAmt, due: c.due,
    instPaid: c.status === CL_PAID ? c.inst : per > 0 ? Math.min(c.inst, Math.floor((c.paidAmt + 0.005) / per)) : 0,
    mine: !!(u && c.userId && c.userId === u.userId), lock: u && us ? claimLock_(c, u, us) : '' };
}
const safeName_ = s => String(s || '').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 40);

/* ส่งเบิก (ทุกคน): ต้องมีรูปใบเสร็จ/สลิป + ยอด */
function claimAdd_(r, u) {
  if (!r.image) return { ok: false, error: 'ต้องถ่ายรูปใบเสร็จก่อนส่งตั้งเบิก' };
  const total = r2_(r.total);
  if (!(total > 0)) return { ok: false, error: 'ต้องใส่ยอดเงินที่เบิก' };
  const items = String(r.items || '').trim().slice(0, 200);
  if (!items) return { ok: false, error: 'ต้องใส่ว่าเบิกค่าอะไร' };
  const d = parseDate_(r.date), ymd = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd');
  const vendor = String(r.vendor || '').trim().slice(0, 120), invNo = String(r.invoiceNo || '').trim().slice(0, 60);
  const norm = v => String(v || '').replace(/\s+/g, '').toLowerCase();
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'ระบบกำลังบันทึกรายการอื่น ลองใหม่อีกครั้ง' };
  try {
    const sh = claimSheet_(ss), rows = claimRows_(sh);
    const dup = rows.filter(function (c) {
      if (c.status === CL_REJECT || c.status === CL_CANCEL) return false;
      if (invNo && c.invNo && norm(c.invNo) === norm(invNo)) return true;
      return c.date === ymd && Math.abs(c.total - total) < 0.005 && norm(c.vendor) === norm(vendor);
    })[0];
    if (dup) return { ok: false, dup: true, error: 'ใบนี้เคยตั้งเบิกแล้ว (' + dup.id + ' โดย ' + dup.by + ' สถานะ ' + dup.status + ')' };
    const now = new Date(), day = Utilities.formatDate(now, 'Asia/Bangkok', 'yyMMdd');
    const n = rows.filter(function (c) { return c.id.indexOf('CL' + day + '-') === 0; }).length + 1;
    const id = 'CL' + day + '-' + String(n).padStart(3, '0');
    const folder = getOrCreate_(getOrCreate_(DriveApp.getFolderById(FOLDER_ID), Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM')), SUB_CLAIM);
    const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(r.image), r.mime || 'image/jpeg',
      ymd + '_' + id + '_' + (safeName_(vendor) || 'receipt') + '_' + total.toFixed(2) + '.jpg'));
    const row = sh.getLastRow() + 1;
    sh.getRange(row, 1, 1, CLAIM_HEAD.length).setValues([[id, now, u.name, u.userId, d, vendor, items, total, file.getUrl(), CL_WAIT,
      '', String(r.category || ''), '', '', '', '', '', '', r.hasVat === true, invNo, String(r.taxId || '').replace(/\D/g, '').slice(0, 13), String(r.note || '').slice(0, 200), '',
      '', '', '']]);
    return { ok: true, id: id, total: total };
  } finally { lock.releaseLock(); }
}

/* คนเบิกแก้ใบของตัวเองได้ ตราบที่ยังเป็น รออนุมัติ (Thipwon สั่ง 12 ธ.ค. 2026): ยอด วันที่ รายละเอียด ร้าน หมายเหตุ · ส่งรูปใหม่มาด้วย = เปลี่ยนรูป
   อนุมัติ/ตีกลับ/จ่ายแล้ว = แก้ไม่ได้ · แก้ใบของคนอื่นไม่ได้ (รวมผู้ดูแล) */
function claimEdit_(r, u) {
  const id = String(r.id || '').trim();
  const total = r2_(r.total);
  if (!(total > 0)) return { ok: false, error: 'ต้องใส่ยอดเงินที่เบิก' };
  const items = String(r.items || '').trim().slice(0, 200);
  if (!items) return { ok: false, error: 'ต้องใส่ว่าเบิกค่าอะไร' };
  const d = parseDate_(r.date), ymd = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd');
  const vendor = String(r.vendor || '').trim().slice(0, 120);
  const norm = v => String(v || '').replace(/\s+/g, '').toLowerCase();
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'ระบบกำลังบันทึกรายการอื่น ลองใหม่อีกครั้ง' };
  try {
    const sh = claimSheet_(ss), rows = claimRows_(sh);
    const c = rows.filter(function (x) { return x.id === id; })[0];
    if (!c) return { ok: false, error: 'ไม่พบรายการ ' + id };
    if (!c.userId || c.userId !== u.userId) return { ok: false, error: 'แก้ได้เฉพาะใบเบิกของตัวเอง' };
    if (c.status !== CL_WAIT) return { ok: false, error: id + ' สถานะเป็น ' + c.status + ' แล้ว แก้ไม่ได้ (แก้ได้เฉพาะใบที่ยังรออนุมัติ)' };
    const invNo = r.image ? String(r.invoiceNo || '').trim().slice(0, 60) : c.invNo;
    const dup = rows.filter(function (x) {
      if (x.id === id || x.status === CL_REJECT || x.status === CL_CANCEL) return false;
      if (invNo && x.invNo && norm(x.invNo) === norm(invNo)) return true;
      return x.date === ymd && Math.abs(x.total - total) < 0.005 && norm(x.vendor) === norm(vendor);
    })[0];
    if (dup) return { ok: false, dup: true, error: 'แก้แล้วจะซ้ำกับใบ ' + dup.id + ' (โดย ' + dup.by + ' สถานะ ' + dup.status + ')' };
    sh.getRange(c.row, 5, 1, 4).setValues([[d, vendor, items, total]]);
    sh.getRange(c.row, 22).setValue(String(r.note || '').slice(0, 200));
    if (r.image) {   // เปลี่ยนรูป: เก็บรูปใหม่ ไม่ลบรูปเดิมใน Drive
      const folder = getOrCreate_(getOrCreate_(DriveApp.getFolderById(FOLDER_ID), Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM')), SUB_CLAIM);
      const file = folder.createFile(Utilities.newBlob(Utilities.base64Decode(r.image), r.mime || 'image/jpeg',
        ymd + '_' + id + '_' + (safeName_(vendor) || 'receipt') + '_' + total.toFixed(2) + '_แก้.jpg'));
      sh.getRange(c.row, 9).setValue(file.getUrl());
      sh.getRange(c.row, 12).setValue(String(r.category || ''));
      sh.getRange(c.row, 19, 1, 3).setValues([[r.hasVat === true, invNo, String(r.taxId || '').replace(/\D/g, '').slice(0, 13)]]);
    }
    return { ok: true, id: id, total: total, newPhoto: !!r.image };
  } finally { lock.releaseLock(); }
}

/* คนเบิกลบใบของตัวเองได้ ตราบที่ยังเป็น รออนุมัติ: เปลี่ยนสถานะเป็น ยกเลิก (ไม่ลบแถว — กันเลขที่ CL ซ้ำ และยังตรวจย้อนหลังได้) · ยังไม่เคยลงบัญชี จึงไม่มีอะไรต้องแก้ในแท็บอื่น */
function claimCancel_(req, u) {
  const id = String(req.id || '').trim();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'ระบบกำลังบันทึกรายการอื่น ลองใหม่อีกครั้ง' };
  try {
    const sh = claimSheet_(SpreadsheetApp.openById(SHEET_ID));
    const c = claimRows_(sh).filter(function (x) { return x.id === id; })[0];
    if (!c) return { ok: false, error: 'ไม่พบรายการ ' + id };
    if (!c.userId || c.userId !== u.userId) return { ok: false, error: 'ลบได้เฉพาะใบเบิกของตัวเอง' };
    if (c.status !== CL_WAIT) return { ok: false, error: id + ' สถานะเป็น ' + c.status + ' แล้ว ลบไม่ได้ (ลบได้เฉพาะใบที่ยังรออนุมัติ)' };
    sh.getRange(c.row, 10).setValue(CL_CANCEL);
    sh.getRange(c.row, 17).setValue('ผู้เบิกลบเอง ' + Utilities.formatDate(new Date(), 'Asia/Bangkok', 'd/M HH:mm'));
    return { ok: true, id: id };
  } finally { lock.releaseLock(); }
}

/* รายการของตัวเอง (ล่าสุด 30) + ยอดที่บริษัทยังค้างคืนตัวเอง */
function claimMine_(u) {
  const rows = claimRows_(claimSheet_(SpreadsheetApp.openById(SHEET_ID))).filter(function (c) { return c.userId === u.userId && c.status !== CL_CANCEL; });
  return { ok: true, items: rows.slice(-30).reverse().map(function (c) { return claimPublic_(c, u); }),
    due: r2_(rows.reduce(function (t, c) { return t + c.due; }, 0)),
    me: { userId: u.userId, name: u.name, role: u.role, admin: u.admin } };
}

/* ผู้ดูแล: รายการรออนุมัติทั้งหมด + ตัวเลือกธุรกิจ/ประเภท + ยอดค้างจ่ายคืนรวม (ไว้ขึ้นที่แท็บ) */
function claimPending_(u) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const rows = claimRows_(claimSheet_(ss)), us = users_(userSheet_(ss));
  const cfg = getConfig_();
  const wait = rows.filter(function (c) { return c.status === CL_WAIT; });
  const dueRows = rows.filter(function (c) { return c.status === CL_DUE; });
  return { ok: true, items: wait.map(function (c) { return claimPublic_(c, u, us); }), total: r2_(wait.reduce(function (t, c) { return t + c.total; }, 0)),
    dueTotal: r2_(dueRows.reduce(function (t, c) { return t + c.due; }, 0)), dueCount: dueRows.length,
    business: cfg.business, categories: cfg.categories };
}

/* แถวค่าใช้จ่าย (รูปแบบเดียวกับ saveRecord_): A วันที่ B ธุรกิจ C ประเภท D รายละเอียด E ยอด F มีใบกำกับ | G,H สูตร | I ผู้ขาย J อ้างอิง K หมายเหตุ L เลขใบกำกับ M เลขผู้เสียภาษี N รูป O ซื้อจาก */
function writeExpenseRow_(ss, o) {
  const sh = ss.getSheetByName(TAB_EXP), row = nextRow_(sh);
  sh.getRange(row, 1, 1, 6).setValues([[o.d, o.business, o.category || 'อื่นๆ', o.items || '', o.total, o.hasVat === true]]);
  if (o.invNo) sh.getRange(row, 12).setNumberFormat('@');
  if (o.taxId) sh.getRange(row, 13).setNumberFormat('@');
  sh.getRange(row, 9, 1, 7).setValues([[o.vendor || '', o.orderRef || '', o.note || '', o.invNo || '', o.taxId || '', o.photoUrl || '', o.source || '']]);
  setCheckbox_(sh.getRange(row, 6), o.hasVat === true);
  sh.getRange(row, 1).setNumberFormat('yyyy-mm-dd');
  return row;
}
/* แถวซื้อ (รูปแบบเดียวกับ saveRecord_ type buy): A วันที่ B ธุรกิจ C ซัพพลายเออร์ D สินค้า E จำนวน F ยอดรวม G มีใบกำกับ | H,I สูตร |
   J เลขใบกำกับ K (ไม่ใช้) L อ้างอิง M หมายเหตุ N รูป O เลขผู้เสียภาษี P ซื้อจาก Q ใบกำกับตัวจริงรับแล้ว
   มีใบกำกับ → Q = FALSE + หมายเหตุ "รอใบกำกับตัวจริง" (รูปจากมือถือถือเป็นสำเนา ตามกติกาแท็บซื้อ) */
function writeBuyRow_(ss, o) {
  const sh = ss.getSheetByName(TAB_BUY), row = nextRow_(sh);
  const hasVat = o.hasVat === true, got = !hasVat;
  sh.getRange(row, 1, 1, 7).setValues([[o.d, 'YANG Haus', o.vendor || '', o.items || '', '', o.total, hasVat]]);
  if (o.invNo) sh.getRange(row, 10).setNumberFormat('@');
  if (o.taxId) sh.getRange(row, 15).setNumberFormat('@');
  sh.getRange(row, 10, 1, 8).setValues([[o.invNo || '', '', '', [o.note, hasVat ? 'รอใบกำกับตัวจริง' : ''].filter(Boolean).join(' | '), o.photoUrl || '', o.taxId || '', o.source || '', got]]);
  setCheckbox_(sh.getRange(row, 7), hasVat);
  setCheckbox_(sh.getRange(row, 17), got);
  sh.getRange(row, 1).setNumberFormat('yyyy-mm-dd');
  return row;
}

/* ผู้ดูแลอนุมัติ = ลงบัญชีเต็มยอด (ยังไม่จ่ายคืน): items [{id, target 'exp'|'buy', business, category, hasVat, installments}]
   อนุมัติใบของตัวเองไม่ได้ · ตรวจครบทุกใบก่อน ถ้ามีใบไหนไม่ผ่าน → ไม่บันทึกเลยทั้งชุด */
function claimApprove_(req, u) {
  const list = req.items || [];
  if (!list.length) return { ok: false, error: 'ยังไม่ได้ติ๊กรายการ' };
  const ss = SpreadsheetApp.openById(SHEET_ID), cfg = getConfig_();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, error: 'มีคนกำลังอนุมัติอยู่ รอสักครู่แล้วลองใหม่' };
  try {
    const sh = claimSheet_(ss), byId = {}, us = users_(userSheet_(ss));
    claimRows_(sh).forEach(function (c) { byId[c.id] = c; });
    const errs = [], todo = [], seen = {};
    list.forEach(function (it) {
      const id = String(it.id || ''), c = byId[id];
      if (!c) return errs.push(id + ': ไม่พบรายการ');
      if (seen[id]) return; seen[id] = true;
      if (c.status !== CL_WAIT) return errs.push(id + ': สถานะเป็น ' + c.status + ' แล้ว (มีคนทำไปก่อน)');
      const lock = claimLock_(c, u, us);
      if (lock === 'own') return errs.push(id + ': อนุมัติใบเบิกของตัวเองไม่ได้ ให้ผู้ดูแลอีกคนอนุมัติ');
      if (lock) return errs.push(id + ': บัญชีนี้อนุมัติได้เฉพาะใบเบิกของเจ้าของ ใบนี้ต้องให้เจ้าของอนุมัติ');
      const target = it.target === 'buy' ? 'buy' : 'exp';
      const business = target === 'buy' ? 'YANG Haus' : String(it.business || '');
      if (cfg.business.indexOf(business) < 0) return errs.push(id + ': ยังไม่ได้เลือกธุรกิจ');
      const inst = it.installments === undefined || it.installments === '' || it.installments === null ? 1 : Number(it.installments);
      if (!(inst >= 1 && inst <= MAX_INSTALLMENTS && Math.floor(inst) === inst)) return errs.push(id + ': จำนวนงวดต้องเป็นเลข 1–' + MAX_INSTALLMENTS);
      const d = parseDate_(c.date);
      const dup = findDuplicate_(ss, c.invNo, d, c.vendor, c.total);
      if (dup) return errs.push(id + ': ซ้ำกับที่ลงไว้แล้วใน ' + dup + ' — ตีกลับหรือเช็คก่อน');
      todo.push({ c: c, d: d, target: target, business: business, inst: inst, hasVat: it.hasVat === true,
        category: target === 'buy' ? '' : (cfg.categories.indexOf(it.category) >= 0 ? it.category : (c.category || 'อื่นๆ')) });
    });
    if (errs.length) return { ok: false, error: 'ยังไม่ได้บันทึก — ' + errs.join(' · '), errors: errs };

    const dm = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'd/M');
    todo.forEach(function (x) {
      const c = x.c;
      // ย้ายรูปใบเสร็จจากโฟลเดอร์รออนุมัติ → ภาษีซื้อ / ใบเสร็จอื่นๆ ของเดือนในใบเสร็จ (ย้ายไม่ได้ก็ไม่เป็นไร ลิงก์เดิมยังใช้ได้)
      try {
        const m = /[-\w]{25,}/.exec(c.photo);
        if (m) DriveApp.getFileById(m[0]).moveTo(getOrCreate_(getOrCreate_(DriveApp.getFolderById(FOLDER_ID), Utilities.formatDate(x.d, 'Asia/Bangkok', 'yyyy-MM')), x.hasVat ? SUB_VAT : SUB_OTHER));
      } catch (e) {}
      const note = ['ตั้งเบิก ' + c.id + ' ผู้เบิก ' + c.by, 'อนุมัติโดย ' + u.name + ' ' + dm, x.inst > 1 ? 'บริษัทผ่อนคืน ' + x.inst + ' งวด' : '', c.note].filter(Boolean).join(' | ');
      const o = { d: x.d, business: x.business, category: x.category, items: c.items, total: c.total, hasVat: x.hasVat,
        vendor: c.vendor, note: note, invNo: c.invNo, taxId: c.taxId, photoUrl: c.photo, source: 'หน้าร้าน' };
      const tab = x.target === 'buy' ? TAB_BUY : TAB_EXP;
      const row = x.target === 'buy' ? writeBuyRow_(ss, o) : writeExpenseRow_(ss, o);
      sh.getRange(c.row, 10, 1, 9).setValues([[CL_DUE, x.business, x.category, '', '', '', u.name, '', tab + ' แถว ' + row]]);
      sh.getRange(c.row, 19).setValue(x.hasVat);
      sh.getRange(c.row, 24, 1, 3).setValues([[x.inst, 0, tab]]);
    });
    SpreadsheetApp.flush();
    return { ok: true, count: todo.length, sum: r2_(todo.reduce(function (t, x) { return t + x.c.total; }, 0)) };
  } finally { lock.releaseLock(); }
}

/* ผู้ดูแล: ยอดที่บริษัทค้างจ่ายคืน แยกรายคน + การจ่ายคืนล่าสุด 10 ครั้ง */
function claimDue_(u) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const rows = claimRows_(claimSheet_(ss)).filter(function (c) { return c.status === CL_DUE; });
  const map = {}, people = [];
  rows.forEach(function (c) {
    const k = c.userId || ('name:' + c.by);
    if (!map[k]) { map[k] = { key: k, by: c.by, due: 0, items: [] }; people.push(map[k]); }
    map[k].due = r2_(map[k].due + c.due);
    map[k].items.push(claimPublic_(c, u));
  });
  people.sort(function (a, b) { return b.due - a.due; });
  const rs = ss.getSheetByName(TAB_REPAY), last = rs ? rs.getLastRow() : 0;
  const recent = last < 2 ? [] : rs.getRange(2, 1, last - 1, REPAY_HEAD.length).getValues().filter(function (r) { return r[0]; }).slice(-10).reverse().map(function (r) {
    return { batch: String(r[0]), date: r[1] instanceof Date ? Utilities.formatDate(r[1], 'Asia/Bangkok', 'yyyy-MM-dd') : String(r[1] || ''),
      by: String(r[2] || ''), amount: Number(r[4]) || 0, method: String(r[5] || ''), claims: String(r[7] || ''), recorder: String(r[8] || '') };
  });
  return { ok: true, people: people, total: r2_(people.reduce(function (t, p) { return t + p.due; }, 0)), recent: recent };
}

/* ผู้ดูแลบันทึกจ่ายคืน 1 ครั้ง (ให้คนเดียว): items [{id, amount}] + method โอน/เงินสด + payDate + สลิป (ไม่บังคับ)
   amount น้อยกว่ายอดคงค้างได้ (จ่ายบางส่วน/ทีละงวด) แต่เกินไม่ได้ · ไม่ลงบัญชีซ้ำ — เพิ่มแถวในแท็บ จ่ายคืน + อัปเดตยอดจ่ายคืนแล้วของใบเบิก */
function claimRepay_(req, u) {
  const list = req.items || [];
  if (!list.length) return { ok: false, error: 'ยังไม่ได้ติ๊กรายการ' };
  const method = req.method === 'เงินสด' ? 'เงินสด' : req.method === 'โอน' ? 'โอน' : '';
  if (!method) return { ok: false, error: 'ต้องเลือกวิธีจ่าย (โอน / เงินสด)' };
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const payD = parseDate_(req.payDate), payYmd = Utilities.formatDate(payD, 'Asia/Bangkok', 'yyyy-MM-dd');
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, error: 'มีคนกำลังบันทึกอยู่ รอสักครู่แล้วลองใหม่' };
  try {
    const sh = claimSheet_(ss), byId = {};
    claimRows_(sh).forEach(function (c) { byId[c.id] = c; });
    const errs = [], todo = [], seen = {};
    list.forEach(function (it) {
      const id = String(it.id || ''), c = byId[id];
      if (!c) return errs.push(id + ': ไม่พบรายการ');
      if (seen[id]) return errs.push(id + ': ส่งมาซ้ำ'); seen[id] = true;
      if (c.status !== CL_DUE) return errs.push(id + ': สถานะเป็น ' + c.status + ' (จ่ายคืนได้เฉพาะใบที่ค้างจ่ายคืน)');
      const amt = r2_(it.amount);
      if (!(amt > 0)) return errs.push(id + ': ต้องใส่ยอดที่จ่ายคืน');
      if (amt > c.due + 0.005) return errs.push(id + ': ยอดจ่าย ' + amt.toFixed(2) + ' เกินยอดคงค้าง ' + c.due.toFixed(2));
      todo.push({ c: c, amt: Math.min(amt, c.due) });
    });
    const who = {};
    todo.forEach(function (x) { who[x.c.userId || ('name:' + x.c.by)] = true; });
    if (Object.keys(who).length > 1) errs.push('ติ๊กรวมหลายคน — บันทึกจ่ายคืนทีละคน');
    if (errs.length) return { ok: false, error: 'ยังไม่ได้บันทึก — ' + errs.join(' · '), errors: errs };

    const sum = r2_(todo.reduce(function (t, x) { return t + x.amt; }, 0));
    const now = new Date(), batch = 'PAY' + Utilities.formatDate(now, 'Asia/Bangkok', 'yyMMdd-HHmmss');
    let slip = '';
    if (req.slip) {
      const f = getOrCreate_(getOrCreate_(DriveApp.getFolderById(FOLDER_ID), Utilities.formatDate(payD, 'Asia/Bangkok', 'yyyy-MM')), SUB_SLIP);
      slip = f.createFile(Utilities.newBlob(Utilities.base64Decode(req.slip), req.slipMime || 'image/jpeg',
        payYmd + '_' + batch + '_' + safeName_(todo[0].c.by) + '_' + sum.toFixed(2) + '.jpg')).getUrl();
    }
    const slipCell = slip || (method === 'โอน' ? 'ไม่มีสลิป' : '');
    const rs = repaySheet_(ss);
    rs.getRange(rs.getLastRow() + 1, 1, 1, REPAY_HEAD.length).setValues([[batch, payD, todo[0].c.by, todo[0].c.userId, sum, method, slipCell,
      todo.map(function (x) { return x.c.id + ':' + x.amt.toFixed(2); }).join(', '), u.name, now]]);
    let closed = 0;
    todo.forEach(function (x) {
      const c = x.c, paid = r2_(c.paidAmt + x.amt), done = paid >= c.total - 0.005;
      if (done) closed++;
      sh.getRange(c.row, 10).setValue(done ? CL_PAID : CL_DUE);
      sh.getRange(c.row, 13, 1, 3).setValues([[method, slipCell, payD]]);
      sh.getRange(c.row, 23).setValue(batch);
      sh.getRange(c.row, 25).setValue(done ? c.total : paid);
    });
    SpreadsheetApp.flush();
    return { ok: true, count: todo.length, closed: closed, sum: sum, method: method, slip: !!slip, batch: batch, by: todo[0].c.by };
  } finally { lock.releaseLock(); }
}

/* ผู้ดูแลตีกลับ: ต้องมีเหตุผล · คนเบิกส่งใหม่ได้ */
function claimReject_(req, u) {
  const reason = String(req.reason || '').trim().slice(0, 200);
  if (!reason) return { ok: false, error: 'ต้องใส่เหตุผลที่ตีกลับ' };
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'ระบบกำลังบันทึกรายการอื่น ลองใหม่อีกครั้ง' };
  try {
    const sh = claimSheet_(SpreadsheetApp.openById(SHEET_ID));
    const c = claimRows_(sh).filter(function (x) { return x.id === String(req.id || ''); })[0];
    if (!c) return { ok: false, error: 'ไม่พบรายการ ' + req.id };
    if (c.status !== CL_WAIT) return { ok: false, error: req.id + ' สถานะเป็น ' + c.status + ' แล้ว' };
    sh.getRange(c.row, 10).setValue(CL_REJECT);
    sh.getRange(c.row, 16, 1, 2).setValues([[u.name, reason]]);
    return { ok: true, id: c.id };
  } finally { lock.releaseLock(); }
}


/* ============================================================
   ริชเมนูชุดผู้ดูแล (6 ปุ่ม) — สร้างผ่าน Messaging API แล้วผูกรายคน · ชุดพนักงาน (3 ปุ่ม) เป็น default ตั้งใน OA Manager
   ครั้งแรก: ใส่ Script property LINE_OA_TOKEN (Channel access token ของ OA "YH In House") → รัน richMenuAdminSetup 1 ครั้ง
   หลังจากนั้นระบบผูก/ถอดให้เองตอนคนนั้นเปิดหน้าจดบัญชีหรือตั้งเบิก (whoami) · แก้รูป/ปุ่ม → push รูปใหม่แล้วรัน richMenuAdminSetup อีกครั้ง
   ริชเมนูที่สร้างทาง API ไม่ขึ้นใน OA Manager และแก้ที่นั่นไม่ได้
   ============================================================ */
const RM_IMAGE = 'https://raw.githubusercontent.com/thipwonh-ship-it/yanghaus-liff/main/richmenu/yanghaus-richmenu-admin.jpg';
const RM_LIFF = { acct: 'https://liff.line.me/2012109669-kGPX1UtI', stock: 'https://liff.line.me/2012109669-qQAVcyBR',
  claim: 'https://liff.line.me/2012109669-N03WhvLZ', ship: 'https://liff.line.me/2012109669-jTtL2UEr' };
function rmToken_() { return PropertiesService.getScriptProperties().getProperty('LINE_OA_TOKEN'); }
function rmFetch_(method, url, opt) {
  const o = Object.assign({ method: method, headers: { Authorization: 'Bearer ' + rmToken_() }, muteHttpExceptions: true }, opt || {});
  const res = UrlFetchApp.fetch(url, o);
  return { code: res.getResponseCode(), text: res.getContentText() };
}
function rmLinked_() { return (PropertiesService.getScriptProperties().getProperty('RICHMENU_ADMIN_LINKED') || '').split(',').filter(Boolean); }
function rmSetLinked_(list) { PropertiesService.getScriptProperties().setProperty('RICHMENU_ADMIN_LINKED', list.join(',')); }
/* ผูก/ถอดชุดผู้ดูแลให้ตรงกับบทบาทปัจจุบันของคนนี้ (เรียกจาก whoami · ไม่มี token หรือยังไม่ได้ setup = ไม่ทำอะไร) */
function richMenuSync_(userId, isAdmin) {
  const id = PropertiesService.getScriptProperties().getProperty('RICHMENU_ADMIN_ID');
  if (!id || !rmToken_()) return;
  const linked = rmLinked_(), has = linked.indexOf(userId) >= 0;
  if (isAdmin && !has) {
    if (rmFetch_('post', 'https://api.line.me/v2/bot/user/' + userId + '/richmenu/' + id).code === 200) { linked.push(userId); rmSetLinked_(linked); }
  } else if (!isAdmin && has) {
    if (rmFetch_('delete', 'https://api.line.me/v2/bot/user/' + userId + '/richmenu').code === 200) rmSetLinked_(linked.filter(function (x) { return x !== userId; }));
  }
}
function allAdminIds_() {
  const ids = adminIds_(), tab = users_(userSheet_(SpreadsheetApp.openById(SHEET_ID)));
  Object.keys(tab).forEach(function (k) { if (tab[k].role === ROLE_ADMIN && ids.indexOf(k) < 0) ids.push(k); });
  return ids;
}
/* รันจาก editor: สร้างริชเมนูชุดผู้ดูแลใหม่ (ลบของเดิมที่ระบบนี้สร้าง) แล้วผูกให้ผู้ดูแลทุกคน */
function richMenuAdminSetup() {
  if (!rmToken_()) { Logger.log('ยังไม่ได้ใส่ Script property LINE_OA_TOKEN'); return; }
  const props = PropertiesService.getScriptProperties();
  const W = 2500, H = 1686, cw = [833, 834, 833], rows = [[0, 928], [928, 758]];
  const uris = [RM_LIFF.acct, RM_LIFF.stock, RM_LIFF.claim + '?mode=approve', RM_LIFF.ship, RM_LIFF.acct + '?mode=cod', RM_LIFF.acct + '?mode=dash'];
  const labels = ['จดบัญชี', 'เช็คสต๊อก', 'อนุมัติเบิก', 'ส่งของที่สาขา', 'ส่ง COD', 'รายจ่ายเดือนนี้'];
  const areas = [];
  rows.forEach(function (r, ri) { let x = 0; cw.forEach(function (w, ci) {
    areas.push({ bounds: { x: x, y: r[0], width: w, height: r[1] }, action: { type: 'uri', label: labels[ri * 3 + ci], uri: uris[ri * 3 + ci] } }); x += w; }); });
  const img = UrlFetchApp.fetch(RM_IMAGE, { muteHttpExceptions: true });
  if (img.getResponseCode() !== 200) { Logger.log('ดึงรูปไม่ได้ ' + img.getResponseCode() + ' ' + RM_IMAGE); return; }
  const made = rmFetch_('post', 'https://api.line.me/v2/bot/richmenu', { contentType: 'application/json',
    payload: JSON.stringify({ size: { width: W, height: H }, selected: true, name: 'YH In House ผู้ดูแล', chatBarText: 'เมนู', areas: areas }) });
  if (made.code !== 200) { Logger.log('สร้างริชเมนูไม่ได้ ' + made.code + ' ' + made.text); return; }
  const id = JSON.parse(made.text).richMenuId;
  const up = rmFetch_('post', 'https://api-data.line.me/v2/bot/richmenu/' + id + '/content', { contentType: 'image/jpeg', payload: img.getBlob().getBytes() });
  if (up.code !== 200) { Logger.log('อัปโหลดรูปไม่ได้ ' + up.code + ' ' + up.text); rmFetch_('delete', 'https://api.line.me/v2/bot/richmenu/' + id); return; }
  const admins = allAdminIds_(), ok = [], bad = [];
  admins.forEach(function (uid) { const r = rmFetch_('post', 'https://api.line.me/v2/bot/user/' + uid + '/richmenu/' + id); (r.code === 200 ? ok : bad).push(uid + (r.code === 200 ? '' : ' (' + r.code + ' ' + r.text + ')')); });
  const old = props.getProperty('RICHMENU_ADMIN_ID');
  props.setProperty('RICHMENU_ADMIN_ID', id); rmSetLinked_(ok);
  if (old && old !== id) rmFetch_('delete', 'https://api.line.me/v2/bot/richmenu/' + old);
  Logger.log(JSON.stringify({ richMenuId: id, linked: ok.length, failed: bad, note: 'ผูกไม่ได้ = คนนั้นยังไม่ได้แอด OA หรือบล็อกอยู่ · จะผูกให้เองตอนเปิดหน้าครั้งถัดไป' }));
}
/* รันจาก editor: เลิกใช้ชุดผู้ดูแล → ทุกคนกลับไปเห็นชุด default ใน OA Manager */
function richMenuAdminRemove() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty('RICHMENU_ADMIN_ID');
  if (!id || !rmToken_()) { Logger.log('ไม่มีริชเมนูชุดผู้ดูแล หรือยังไม่ได้ใส่ LINE_OA_TOKEN'); return; }
  const r = rmFetch_('delete', 'https://api.line.me/v2/bot/richmenu/' + id);
  if (r.code === 200) { props.deleteProperty('RICHMENU_ADMIN_ID'); props.deleteProperty('RICHMENU_ADMIN_LINKED'); }
  Logger.log('ลบ ' + id + ' → ' + r.code + ' ' + r.text);
}
/* รันจาก editor: ดูสถานะ (ไม่แสดงค่า token) */
function richMenuStatus() {
  const props = PropertiesService.getScriptProperties();
  Logger.log(JSON.stringify({ LINE_OA_TOKEN: rmToken_() ? 'มี' : 'ไม่มี', RICHMENU_ADMIN_ID: props.getProperty('RICHMENU_ADMIN_ID') ? 'มี' : 'ไม่มี',
    linked: rmLinked_().length, admins: allAdminIds_().length, COD_ADMINS: adminIds_().length }));
}


function nextRow_(sh) {
  const a = sh.getRange('A:A').getValues();
  let last = 0;
  for (let i = 0; i < a.length; i++) if (a[i][0] !== '' && a[i][0] !== null) last = i + 1;
  return last + 1;
}

function getOrCreate_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/* รายชื่อรุ่นที่คีย์นี้ใช้ได้จริง (ถาม Google วันละครั้ง เก็บใน cache) เรียงตาม GEMINI_PREFER */
function geminiModels_(key) {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('gemini_models');
  if (hit) return JSON.parse(hit);
  let names = [];
  try {
    const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=' + key, { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) {
      names = (JSON.parse(r.getContentText()).models || [])
        .filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0)
        .map(m => m.name.replace('models/', ''))
        .filter(n => !/tts|audio|image|embedding|live|preview|exp|thinking/i.test(n));
    }
  } catch (e) {}
  const ordered = [];
  GEMINI_PREFER.forEach(p => names.forEach(n => { if (n.indexOf(p) === 0 && ordered.indexOf(n) < 0) ordered.push(n); }));
  const list = ordered.length ? ordered.slice(0, 4) : GEMINI_PREFER;
  cache.put('gemini_models', JSON.stringify(list), 21600);
  return list;
}

/* เรียก Gemini: รุ่นที่เคยใช้ได้ก่อน → 404 ข้าม / 503,429 ลองซ้ำ 1 ครั้งแล้วไปรุ่นถัดไป */
function geminiFetch_(key, body) {
  const props = PropertiesService.getScriptProperties();
  const models = geminiModels_(key);
  const remembered = props.getProperty('GEMINI_MODEL_OK');
  const order = remembered && models.indexOf(remembered) >= 0 ? [remembered].concat(models.filter(m => m !== remembered)) : models;
  const opt = { method: 'post', contentType: 'application/json', payload: JSON.stringify(body), muteHttpExceptions: true };
  let res = null, best = null;
  for (const m of order) {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent?key=' + key;
    for (let attempt = 0; attempt < 2; attempt++) {
      res = UrlFetchApp.fetch(url, opt);
      const c = res.getResponseCode();
      if (c === 404) break;
      if (c === 503 || c === 429) { best = res; Utilities.sleep(1000); continue; }
      if (c === 200 && m !== remembered) props.setProperty('GEMINI_MODEL_OK', m);
      return res;
    }
  }
  return best || res;
}

/* =====================================================================
 * 🗃 สต๊อกยาง/ล้อ (เพิ่ม 2026-11-06)
 * แท็บ: สินค้า (1 แถว/รหัส) · สต๊อกเคลื่อนไหว (ทุกการเข้า-ออก, จำนวน + เข้า / − ออก) · สต๊อกคงเหลือ (สูตร ห้ามพิมพ์)
 * รหัส = ยี่ห้อ 2 ตัว + รุ่น 2 ตัว + เบอร์ ติดกัน: ยาง ATLANDER AX88 225/55R18 → ATAX2255518 · ล้อ KAYS K12 18x8.5 5x114.3 ดำ → KAK118855114BK
 *   ไม่มีรุ่น → ยี่ห้อ 4 ตัวแรก + เบอร์ (DEES2656517) · ปี DOT ไม่อยู่ในรหัส (ช่อง E) · ชนกัน → รุ่น 3 ตัว → 4 ตัว → (ล้อ) เติม ET → -2, -3
 * ===================================================================== */
const TAB_PROD = 'สินค้า';
const TAB_MOVE = 'สต๊อกเคลื่อนไหว';
const STOCK_FOLDER_NAME = 'YANG Haus สต๊อก (รูป)';
const MOVE_LABEL = { count: 'นับตั้งต้น', in: 'รับเข้า', out: 'ตัดออก' };

const STOCK_PROMPTS = {
  sidewall:
    'You are reading ONE photo for stock counting: either a car TIRE sidewall or an alloy WHEEL (rim). Return ONLY JSON with keys:\n' +
    'kind ("tire" | "wheel"), brand (as printed, uppercase, e.g. ATLANDER, MICHELIN, KAYS), model (tread pattern / wheel model as printed, e.g. AX88, PILOT SPORT 4, K12; empty if none), ' +
    'size (tire: width/aspect R rim like 225/50R18 — keep ZR or LT if printed; wheel: diameter x width like 18x8.5), load_speed (tire load index + speed symbol e.g. 98W; empty if none), ' +
    'dot (tire production date = the LAST 4 digits of the DOT serial, format WWYY, e.g. 2526 = week 25 of 2026; usually inside an oval at the end of "DOT ...."; empty if not visible — never guess), ' +
    'pcd (wheel bolt pattern e.g. 5x114.3; empty for tire), et (wheel offset number e.g. 35 or -10; empty for tire), color (wheel colour, short Thai e.g. ดำ, ดำด้าน, เงิน, ไทเท, บรอนซ์, ขาว, กันเมทัล; empty for tire), confidence (0-1).',
  stockbill:
    'You are reading a Thai supplier delivery note / invoice / tax invoice for tires or wheels bought into stock by our shop YANG Haus (บริษัท ตามโกล์บ จำกัด — never return us as vendor). Return ONLY JSON with keys:\n' +
    'doc_type (tax_invoice_original | tax_invoice_copy | delivery_note | receipt | other), date (YYYY-MM-DD; Thai year พ.ศ. minus 543), vendor (seller name, no address), tax_id (seller 13 digits, digits only), ' +
    'invoice_no (document number), total (grand total number), is_tax_invoice (true if it is or references a ใบกำกับภาษี with VAT), ' +
    'lines (array, one per product line: {kind ("tire"|"wheel"), brand, model, size (tire like 225/50R18, wheel like 18x8.5), pcd, et, color, qty (pieces), unit_price (price per piece INCLUDING VAT; if prices are before VAT and a VAT line is shown, multiply by 1.07), dot (4-digit WWYY only if printed, else empty)}), confidence (0-1).',
  label:
    'You are reading a Thai e-commerce SHIPPING LABEL (ใบปะหน้า) from Shopee, TikTok Shop, Lazada or a carrier (SPX, Flash, J&T, Kerry...) for a shop selling tires and wheels. Return ONLY JSON with keys:\n' +
    'platform (Shopee | TikTok | Lazada | อื่นๆ), order_no (order number / หมายเลขคำสั่งซื้อ / Order ID), tracking (tracking / parcel number), customer (receiver name), date (YYYY-MM-DD if an order or ship date is printed, else empty), ' +
    'lines (array, one per product line printed on the label: {sku (seller SKU / เลข SKU if printed, else empty), name (product name as printed, shortened), variation (ตัวเลือกสินค้า text if any), qty (quantity printed), ' +
    'pieces (number of individual tires/wheels = qty × pieces per set when the name or variation says a set, e.g. "ชุด 4 เส้น", "4 วง", "set of 4" → qty×4; otherwise = qty), size (tire size like 225/50R18 or wheel size like 18x8.5 found in name/variation, else empty), brand (if found, else empty)}), confidence (0-1).'
};

/* ---------- รหัสสินค้า ---------- */
const sNorm_ = s => String(s || '').toUpperCase().replace(/[^A-Z0-9ก-๙]/g, '');
const sLatin_ = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
function brand2_(b) { const l = sLatin_(b); return l ? l.slice(0, 2) : (sNorm_(b).slice(0, 2) || 'XX'); }
function tireSizeCode_(s) {
  s = String(s || '').toUpperCase();
  let m = /(\d{3})\s*\/\s*(\d{2})\s*Z?\s*R?\s*F?\s*(\d{2})/.exec(s);
  if (m) return m[1] + m[2] + m[3];
  m = /(\d{2})\s*[X×*]\s*(\d{1,2}(?:\.\d+)?)\s*R?\s*(\d{2})/.exec(s);   // LT 31x10.5R15
  if (m) return m[1] + String(m[2]).replace('.', '') + m[3];
  return sLatin_(s);
}
function wheelSizeCode_(s) {
  const m = /(\d{2})\s*[xX×*]\s*(\d{1,2}(?:\.\d+)?)/.exec(String(s || ''));
  return m ? m[1] + String(Math.round(Number(m[2]) * 10)) : sLatin_(s);
}
function pcdCode_(s) {
  const m = /(\d)\s*[xXH×*\-\/]\s*(\d{3})/.exec(String(s || ''));
  return m ? m[1] + m[2] : sLatin_(s);
}
function etCode_(s) {
  const m = /(-?\d+)/.exec(String(s || '').replace(/\s/g, ''));
  if (!m) return '';
  const n = Number(m[1]);
  return n < 0 ? 'ETN' + Math.abs(n) : 'ET' + n;
}
const COLOR_CODES = [['ดำด้าน', 'MBK'], ['MATTE BLACK', 'MBK'], ['ดำเงา', 'GBK'], ['GLOSS BLACK', 'GBK'], ['กันเมทัล', 'GM'], ['GUNMETAL', 'GM'], ['ไทเท', 'TI'], ['TITAN', 'TI'],
  ['บรอนซ์', 'BZ'], ['BRONZE', 'BZ'], ['ขัดเงา', 'PL'], ['POLISH', 'PL'], ['โครม', 'CR'], ['CHROME', 'CR'], ['ดำ', 'BK'], ['BLACK', 'BK'], ['เงิน', 'SV'], ['SILVER', 'SV'],
  ['ทอง', 'GD'], ['GOLD', 'GD'], ['ขาว', 'WH'], ['WHITE', 'WH'], ['เทา', 'GY'], ['GREY', 'GY'], ['GRAY', 'GY'], ['แดง', 'RD'], ['RED', 'RD'], ['น้ำเงิน', 'BL'], ['ฟ้า', 'BL'], ['BLUE', 'BL']];
function colorCode_(s) {
  const u = String(s || '').toUpperCase().trim();
  if (!u) return '';
  for (const [k, c] of COLOR_CODES) if (u.indexOf(k) >= 0) return c;
  return sLatin_(u).slice(0, 3);
}
function isWheel_(kind) { return /wheel|ล้อ/i.test(String(kind || '')); }
function prodParts_(p) {
  const w = isWheel_(p.kind);
  return w ? { w, b: brand2_(p.brand), m: sLatin_(p.model), sz: wheelSizeCode_(p.size), pcd: pcdCode_(p.pcd), et: etCode_(p.et), col: colorCode_(p.color) }
           : { w, b: brand2_(p.brand), m: sLatin_(p.model), sz: tireSizeCode_(p.size) };
}
function makeCode_(p, mLen) {
  const x = prodParts_(p);
  const head = x.m ? x.b + x.m.slice(0, mLen || 2) : sLatin_(p.brand).slice(0, 4) || x.b;   // ไม่มีรุ่น → ยี่ห้อ 4 ตัวแรก (DEESTONE → DEES)
  return x.w ? head + x.sz + x.pcd + x.col : head + x.sz;
}
function prodKey_(p) {
  const x = prodParts_(p);
  return [x.w ? 'W' : 'T', sNorm_(p.brand), sNorm_(p.model), x.sz, x.pcd || '', x.et || '', x.col || ''].join('|');
}
function fullName_(p) {
  const m = /(-?\d+)/.exec(String(p.et || '').replace(/\s/g, ''));
  const et = m ? 'ET' + Number(m[1]) : '';
  return (isWheel_(p.kind) ? [p.brand, p.model, p.size, p.pcd, et, p.color] : [p.brand, p.model, p.size])
    .map(s => String(s || '').trim()).filter(Boolean).join(' ');
}

/* ---------- อ่านชีท ---------- */
function readProducts_(ss) {
  const sh = ss.getSheetByName(TAB_PROD);
  const last = nextRow_(sh) - 1;   // ไม่ใช้ getLastRow: คอลัมน์ J,K เป็นสูตร MAP ยาวทั้งคอลัมน์
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 9).getValues().map((r, i) => r[0] ? {
    row: i + 2, code: String(r[0]).trim(), kind: isWheel_(r[1]) ? 'wheel' : 'tire', brand: String(r[2]), model: String(r[3]), size: String(r[4]),
    pcd: String(r[5]), et: String(r[6]), color: String(r[7]), name: String(r[8] || '')
  } : null).filter(Boolean);
}
function readMoves_(ss) {
  const sh = ss.getSheetByName(TAB_MOVE);
  const last = nextRow_(sh) - 1;
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, 12).getValues().map((r, i) => ({
    row: i + 2, date: r[0], type: String(r[1]), code: String(r[2]).trim(), dot: String(r[4]).trim(), qty: Number(r[5]) || 0, cost: Number(r[6]) || 0,
    docNo: String(r[10]).trim(), tracking: String(r[11]).trim()
  })).filter(m => m.code);
}
function balances_(moves) {
  const b = {};
  moves.forEach(m => {
    const k = m.code + '|' + m.dot;
    const x = b[k] || (b[k] = { code: m.code, dot: m.dot, qty: 0, inQty: 0, inVal: 0, first: null });
    x.qty += m.qty;
    if (m.qty > 0) {
      if (m.cost > 0) { x.inQty += m.qty; x.inVal += m.qty * m.cost; }   // ต้นทุนเฉลี่ย: นับเฉพาะแถวที่ใส่ราคา
      if (m.date instanceof Date && (!x.first || m.date < x.first)) x.first = m.date;
    }
  });
  return b;
}

/* รายการสินค้า + คงเหลือ (ทุกคนดูได้) */
function stockList_() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  if (!ss.getSheetByName(TAB_PROD) || !ss.getSheetByName(TAB_MOVE)) return { ok: false, error: 'ยังไม่มีแท็บ ' + TAB_PROD + ' / ' + TAB_MOVE + ' ในชีท' };
  const prods = readProducts_(ss);
  const byCode = {}; prods.forEach(p => byCode[p.code] = p);
  const bal = balances_(readMoves_(ss));
  const balances = Object.keys(bal).map(k => bal[k]).filter(x => Math.abs(x.qty) > 1e-9).map(x => {
    const p = byCode[x.code] || {};
    return { code: x.code, dot: x.dot, qty: x.qty, avgCost: x.inQty ? +(x.inVal / x.inQty).toFixed(2) : 0,
      first: x.first ? Utilities.formatDate(x.first, 'Asia/Bangkok', 'yyyy-MM-dd') : '', name: p.name || x.code, kind: p.kind || 'tire', brand: p.brand || '', size: p.size || '' };
  });
  // เรียง: ประเภท → ยี่ห้อ → ขนาด → ปี DOT เก่าก่อน (ขายของเก่าก่อน)
  const dotKey = d => /^\d{4}$/.test(d) ? d.slice(2) + d.slice(0, 2) : '9999';
  balances.sort((a, b) => (a.kind + a.brand + a.size).localeCompare(b.kind + b.brand + b.size) || dotKey(a.dot).localeCompare(dotKey(b.dot)));
  return { ok: true, products: prods.map(p => ({ code: p.code, kind: p.kind, brand: p.brand, model: p.model, size: p.size, pcd: p.pcd, et: p.et, color: p.color, name: p.name })), balances };
}

function stockFolder_(d) {
  const props = PropertiesService.getScriptProperties();
  let root = null;
  const id = props.getProperty('STOCK_FOLDER_ID');
  if (id) { try { root = DriveApp.getFolderById(id); } catch (e) { root = null; } }
  if (!root) {
    const it = DriveApp.getFoldersByName(STOCK_FOLDER_NAME);
    root = it.hasNext() ? it.next() : DriveApp.createFolder(STOCK_FOLDER_NAME);
    props.setProperty('STOCK_FOLDER_ID', root.getId());
  }
  return getOrCreate_(root, Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM'));
}
function savePic_(folder, b64, name) {
  if (!b64) return '';
  return folder.createFile(Utilities.newBlob(Utilities.base64Decode(b64), 'image/jpeg', name.replace(/[\\/:*?"<>|]/g, '') + '.jpg')).getUrl();
}

/* หา/สร้างรหัสสินค้า — key เดียวกัน = รหัสเดิม · รหัสชนกันแต่คนละสินค้า → ต่อท้าย -2, -3 */
function findOrCreateProduct_(sh, prods, p, d) {
  const key = prodKey_(p);
  const hit = prods.find(x => prodKey_(x) === key);
  if (hit) return { code: hit.code, name: hit.name || fullName_(hit), isNew: false };
  const taken = c => prods.some(x => x.code.toUpperCase() === c.toUpperCase());
  const tries = [makeCode_(p, 2), makeCode_(p, 3), makeCode_(p, 4)];   // ATAX… → ATAX8… → ATAX88…
  if (isWheel_(p.kind) && etCode_(p.et)) {
    // ล้อรุ่น/ขนาด/PCD/สีเดียวกัน ต่างแค่ออฟ → เติม ET ต่อท้าย KAK118855114BK40 (ก่อนขยายชื่อรุ่น)
    const noEt = k => k.split('|').slice(0, 5).concat(k.split('|').slice(6)).join('|');
    const hit = prods.find(x => x.code.toUpperCase() === tries[0].toUpperCase());
    const etTry = tries[0] + etCode_(p.et).replace('ET', '');
    if (hit && noEt(prodKey_(hit)) === noEt(key)) tries.unshift(etTry); else tries.push(etTry);
  }
  let code = tries.find(c => !taken(c));
  if (!code) { let n = 2; const base = tries[0]; code = base + '-' + n; while (taken(code)) code = base + '-' + (++n); }
  const name = fullName_(p);
  const row = nextRow_(sh);
  sh.getRange(row, 1, 1, 9).setValues([[code, isWheel_(p.kind) ? 'ล้อ' : 'ยาง', String(p.brand || '').trim().toUpperCase(), String(p.model || '').trim(), String(p.size || '').trim().toUpperCase(),
    String(p.pcd || '').trim(), String(p.et || '').trim(), String(p.color || '').trim(), name]]);
  sh.getRange(row, 7).setNumberFormat('@');
  sh.getRange(row, 13).setValue(d).setNumberFormat('yyyy-mm-dd');
  const np = { row, code, kind: isWheel_(p.kind) ? 'wheel' : 'tire', brand: String(p.brand || '').trim().toUpperCase(), model: String(p.model || '').trim(), size: String(p.size || '').trim().toUpperCase(),
    pcd: String(p.pcd || '').trim(), et: String(p.et || '').trim(), color: String(p.color || '').trim(), name };
  prods.push(np);
  return { code, name, isNew: true };
}

/* บันทึกสต๊อก: mode count | in | out · items = [{code?, kind, brand, model, size, pcd, et, color, dot, qty, cost, cond, loc, image}] */
function stockSave_(r) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { ok: false, error: 'มีคนกำลังบันทึกอยู่ ลองใหม่อีกครั้ง' };
  try {
    const ss = SpreadsheetApp.openById(SHEET_ID);
    const shP = ss.getSheetByName(TAB_PROD), shM = ss.getSheetByName(TAB_MOVE);
    if (!shP || !shM) return { ok: false, error: 'ยังไม่มีแท็บ ' + TAB_PROD + ' / ' + TAB_MOVE };
    const mode = MOVE_LABEL[r.mode] ? r.mode : '';
    if (!mode) return { ok: false, error: 'mode ไม่ถูกต้อง' };
    const items = (r.items || []).filter(it => Number(it.qty));
    if (!items.length) return { ok: false, error: 'ยังไม่มีรายการ' };
    const d = parseDate_(r.date);
    const docNo = String(r.docNo || '').trim(), tracking = String(r.tracking || '').trim().toUpperCase();
    const moves = readMoves_(ss);
    const U = s => String(s || '').trim().toUpperCase();

    // กันซ้ำ: ตัดออก → เลขออเดอร์/เลขพัสดุเดิม · รับเข้า → เลขบิลเดิม
    if (mode === 'out' && (docNo || tracking)) {
      const m = moves.find(x => x.type === MOVE_LABEL.out && ((docNo && U(x.docNo) === U(docNo)) || (tracking && U(x.tracking) === tracking)));
      if (m) return { ok: false, dup: true, where: TAB_MOVE + ' แถว ' + m.row + ' (ตัดสต๊อกออเดอร์/พัสดุนี้ไปแล้ว)' };
    }
    if (mode === 'in' && docNo) {
      const m = moves.find(x => x.type === MOVE_LABEL.in && U(x.docNo) === U(docNo));
      if (m) return { ok: false, dup: true, where: TAB_MOVE + ' แถว ' + m.row + ' (บิล ' + docNo + ' ลงสต๊อกแล้ว)' };
    }

    // ตรวจ DOT (ยาง): WWYY สัปดาห์ 01-53
    for (const it of items) {
      const dot = String(it.dot || '').trim();
      if (dot && !/^(0[1-9]|[1-4]\d|5[0-3])\d{2}$/.test(dot)) return { ok: false, error: 'DOT "' + dot + '" ไม่ถูกต้อง — ต้องเป็นตัวเลข 4 หลัก สัปดาห์+ปี เช่น 2526' };
    }

    const folder = stockFolder_(d);
    const ymd = Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd');
    const by = r.by || '';
    let buyRow = 0, buyNote = '', docUrl = '';

    // รับเข้าจากบิล + ลงแท็บซื้อด้วย (ใช้ระบบซื้อเดิม: กันซ้ำ/รอใบกำกับตัวจริง/เก็บรูปใน ส่งบัญชี)
    if (mode === 'in' && r.alsoBuy) {
      const sumQty = items.reduce((t, it) => t + Math.abs(Number(it.qty) || 0), 0);
      const summary = items.map(it => fullName_(it) + ' x' + Math.abs(Number(it.qty))).join(', ').slice(0, 200);
      const total = Number(r.billTotal) || items.reduce((t, it) => t + Math.abs(Number(it.qty) || 0) * (Number(it.cost) || 0), 0);
      const res = saveRecord_({ type: 'buy', date: r.date, business: 'YANG Haus', vendor: r.party || '', invoiceNo: docNo, taxId: r.taxId || '', items: summary, qty: sumQty,
        total, hasVat: !!r.hasVat, docType: r.docType || 'copy', image: r.docImage || '', mime: 'image/jpeg', note: 'เข้าสต๊อก', by, source: 'หน้าร้าน' });
      if (res.ok) { buyRow = res.row; docUrl = res.photoUrl || ''; buyNote = res.markedOriginal ? 'ติ๊กใบกำกับตัวจริงที่แท็บซื้อแถว ' + res.row : 'ลงแท็บซื้อแถว ' + res.row; }
      else if (res.dup) buyNote = 'แท็บซื้อมีบิลนี้แล้ว (' + res.where + ') ไม่ลงซ้ำ';
      else return { ok: false, error: 'ลงแท็บซื้อไม่สำเร็จ: ' + (res.error || '') };
    }
    if (!docUrl && r.docImage) docUrl = savePic_(folder, r.docImage, ymd + '_' + MOVE_LABEL[mode] + '_' + (docNo || tracking || r.party || 'เอกสาร'));

    const prods = readProducts_(ss);
    const bal = balances_(moves);
    const out = [], newCodes = [], warn = [];
    let row = nextRow_(shM);
    const now = Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd HH:mm');
    items.forEach((it, i) => {
      let code, name;
      if (mode === 'out') {
        const p = prods.find(x => x.code === String(it.code || '').trim());
        if (!p) { warn.push('ไม่พบรหัส ' + (it.code || '(ว่าง)') + ' — ข้าม'); return; }
        code = p.code; name = p.name || fullName_(p);
      } else {
        const f = findOrCreateProduct_(shP, prods, it, d);
        code = f.code; name = f.name; if (f.isNew) newCodes.push(code);
      }
      const dot = String(it.dot || '').trim();
      const qtyAbs = Math.abs(Number(it.qty) || 0);
      const b = bal[code + '|' + dot];
      let cost = Number(it.cost) || '';
      if (mode === 'out') {
        cost = b && b.inQty ? +(b.inVal / b.inQty).toFixed(2) : '';
        if (!b || b.qty < qtyAbs - 1e-9) warn.push(name + ' DOT ' + (dot || '-') + ' เหลือ ' + (b ? b.qty : 0) + ' แต่ตัด ' + qtyAbs + ' → ยอดติดลบ เช็คอีกที');
      }
      const pic = it.image ? savePic_(folder, it.image, ymd + '_' + code + '_' + (dot || 'nodot') + '_' + (i + 1)) : '';
      const photos = [pic, docUrl].filter(Boolean).join(' | ');
      const qty = mode === 'out' ? -qtyAbs : qtyAbs;
      // A วันที่ B รายการ C รหัส D ชื่อ E DOT F จำนวน G ต้นทุน | H สูตร | I เหตุผล J คู่ค้า K เลขบิล L เลขพัสดุ M สภาพ N ที่เก็บ O รูป P ผู้บันทึก Q หมายเหตุ R เวลา
      shM.getRange(row, 1, 1, 7).setValues([[d, MOVE_LABEL[mode], code, name, dot, qty, cost]]);
      shM.getRange(row, 9, 1, 10).setValues([[r.reason || MOVE_LABEL[mode], r.party || '', docNo, tracking, it.cond || '', it.loc || '', photos, by, [r.note, it.note].filter(Boolean).join(' | '), now]]);
      shM.getRange(row, 1).setNumberFormat('yyyy-mm-dd');
      // อัปเดตยอดในหน่วยความจำ (กันเตือนผิดเมื่อมีหลายแถวรหัสเดียวกัน)
      const k = code + '|' + dot, x = bal[k] || (bal[k] = { code, dot, qty: 0, inQty: 0, inVal: 0, first: d });
      x.qty += qty; if (qty > 0 && Number(cost) > 0) { x.inQty += qty; x.inVal += qty * Number(cost); }
      out.push({ row, code, name, dot, qty, cost, left: x.qty });
      row++;
    });
    if (!out.length) return { ok: false, error: warn.join(' / ') || 'ไม่มีรายการที่บันทึกได้' };
    return { ok: true, mode, label: MOVE_LABEL[mode], lines: out, newCodes, warn, buyRow, buyNote, docUrl };
  } finally {
    lock.releaseLock();
  }
}

/* ทดสอบรหัสใน editor: เลือก testStockCode แล้วกด Run */
function testStockCode() {
  Logger.log(makeCode_({ kind: 'tire', brand: 'ATLANDER', model: 'AX88', size: '225/55R18' }));   // ATAX2255518
  Logger.log(makeCode_({ kind: 'wheel', brand: 'KAYS', model: 'K12', size: '18x8.5', pcd: '5x114.3', et: '35', color: 'ดำ' }));
  Logger.log(JSON.stringify(stockList_()).slice(0, 500));
}

/* ทดสอบใน editor: เลือก testConfig แล้วกด Run (ครั้งแรกจะขอสิทธิ์) */
function testConfig() { Logger.log(JSON.stringify(getConfig_())); }
/* รันจาก editor หลังวางโค้ดรุ่นสิทธิ์/ตั้งเบิก: สร้างแท็บ ผู้ใช้ + ตั้งเบิก ถ้ายังไม่มี แล้วรายงานจำนวน (ไม่แสดง userId) */
function testRoles() {
  const ss = SpreadsheetApp.openById(SHEET_ID), us = users_(userSheet_(ss));
  const n = {}; Object.keys(us).forEach(function (k) { n[us[k].role] = (n[us[k].role] || 0) + 1; });
  Logger.log(JSON.stringify({ COD_ADMINS: adminIds_().length, 'แท็บผู้ใช้': n, 'แท็บตั้งเบิก': claimRows_(claimSheet_(ss)).length, LINE_CHANNEL_ID: noCid_() ? 'ไม่มี' : 'มี' }));
}

/* ทดสอบคีย์ + รุ่นโมเดล Gemini โดยไม่ต้องใช้รูป: เลือก testGemini แล้วกด Run ดู Execution log */
function testGemini() {
  const key = geminiKey_();
  if (!key) { Logger.log('ไม่พบ GEMINI_API_KEY ใน Script properties'); return; }
  Logger.log('key ขึ้นต้น ' + key.slice(0, 6) + '… ยาว ' + key.length);
  const res = geminiFetch_(key, { contents: [{ parts: [{ text: 'ตอบคำว่า OK' }] }] });
  Logger.log('รุ่นที่ใช้ได้: ' + JSON.stringify(geminiModels_(key)));
  Logger.log('รุ่นที่ใช้ล่าสุด: ' + PropertiesService.getScriptProperties().getProperty('GEMINI_MODEL_OK'));
  Logger.log('HTTP ' + res.getResponseCode() + ' → ' + res.getContentText().slice(0, 400));
}
