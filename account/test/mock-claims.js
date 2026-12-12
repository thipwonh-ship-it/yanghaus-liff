/* ทดสอบระบบเบิกเงิน/อนุมัติ/จ่ายคืน ของ account/Code.gs กับชีท + Drive จำลอง (ไม่แตะของจริง)
   รัน: node account/test/mock-claims.js   → ต้องขึ้น "ผ่านทั้งหมด" */
const fs = require('fs'), path = require('path'), vm = require('vm');

// ---------- ชีทจำลอง ----------
function colNum(s) { let n = 0; for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64); return n; }
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); }
  _grow() { while (this.sh.d.length < this.r + this.nr - 1) this.sh.d.push([]); }
  getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const row = this.sh.d[this.r - 1 + i] || [], x = []; for (let j = 0; j < this.nc; j++) { const v = row[this.c - 1 + j]; x.push(v === undefined ? '' : v); } o.push(x); } return o; }
  getValue() { return this.getValues()[0][0]; }
  setValues(v) { if (v.length !== this.nr || v.some(x => x.length !== this.nc)) throw new Error('setValues ขนาดไม่ตรง ' + this.nr + 'x' + this.nc + ' ที่ ' + this.sh.name);
    this._grow(); v.forEach((row, i) => row.forEach((x, j) => { this.sh.d[this.r - 1 + i][this.c - 1 + j] = x; })); return this; }
  setValue(x) { this._grow(); for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh.d[this.r - 1 + i][this.c - 1 + j] = x; return this; }
  setNumberFormat() { return this; } setDataValidation() { return this; } setFontWeight() { return this; }
}
class Sheet {
  constructor(name, d, cols) { this.name = name; this.d = d || []; this.cols = cols || 26; }
  getName() { return this.name; }
  getLastRow() { for (let i = this.d.length; i > 0; i--) if ((this.d[i - 1] || []).some(v => v !== '' && v !== undefined && v !== null)) return i; return 0; }
  getMaxColumns() { return this.cols; }
  insertColumnsAfter(_, n) { this.cols += n; }
  setFrozenRows() {}
  appendRow(r) { this.d.length = this.getLastRow(); this.d.push(r.slice()); }
  getRange(a, b, c, d) {
    if (typeof a === 'string') {
      let m = /^([A-Z]+):([A-Z]+)$/.exec(a);
      if (m) return new Range(this, 1, colNum(m[1]), Math.max(this.d.length, 1), colNum(m[2]) - colNum(m[1]) + 1);
      m = /^([A-Z]+)(\d+)$/.exec(a);
      if (m) return new Range(this, +m[2], colNum(m[1]), 1, 1);
      throw new Error('range ' + a);
    }
    return new Range(this, a, b, c || 1, d || 1);
  }
}
const D = s => new Date(s + 'T00:00:00+07:00');
function freshBook() {
  const cfg = []; for (let i = 0; i < 44; i++) cfg.push(new Array(13).fill(''));
  ['YANG Haus', 'ปริ้นเตอร์', 'ส่วนกลาง'].forEach((b, i) => cfg[4 + i][0] = b);
  ['อุปกรณ์/วัสดุ', 'ค่าแพ็ค', 'สินทรัพย์ (คิดค่าเสื่อม ไม่หักกำไรทันที)', 'อื่นๆ'].forEach((b, i) => cfg[4 + i][6] = b);
  return {
    'ตั้งค่า': new Sheet('ตั้งค่า', cfg),
    'ค่าใช้จ่าย': new Sheet('ค่าใช้จ่าย', [['วันที่', 'ธุรกิจ', 'ประเภท', 'รายละเอียด', 'ยอด', 'มีใบกำกับ', 'ฐาน', 'VAT', 'ผู้ขาย', 'อ้างอิง', 'หมายเหตุ', 'เลขใบกำกับ'],
      [D('2026-12-01'), 'YANG Haus', 'อื่นๆ', 'ของเดิม', 999, false, '', '', 'ร้านเดิม', '', '', '']]),
    'ซื้อ': new Sheet('ซื้อ', [['วันที่', 'ธุรกิจ', 'ซัพพลายเออร์', 'สินค้า', 'จำนวน', 'ยอด']]),
    'ผู้ใช้': new Sheet('ผู้ใช้', [['userId', 'ชื่อ LINE', 'บทบาท', 'วันที่ขอ', 'หมายเหตุ'], ['U_DEEN', 'ดีน', 'พนักงาน', '', ''],
      ['U_OI', 'อ้อย', 'ผู้ดูแล', '', '', 'เฉพาะเจ้าของ']]),   // อ้อย อยู่ทั้ง COD_ADMINS และถูกจำกัดในแท็บ → ต้องถูกจำกัด
  };
}
let book = freshBook();
const props = { COD_ADMINS: 'U_THIP,U_OI', LINE_CHANNEL_ID: '123' }, cache = {};
const pad = (n, l) => String(n).padStart(l || 2, '0');
const sandbox = {
  console, JSON, Math, Date, Number, String, Object, Array, parseInt, parseFloat, isNaN, RegExp, Error,
  Logger: { log() {} },
  SpreadsheetApp: {
    openById: () => ({ getSheetByName: n => book[n] || null, insertSheet: n => (book[n] = new Sheet(n)) }),
    flush() {}, newDataValidation: () => ({ requireCheckbox() { return this; }, build() { return {}; } }),
  },
  DriveApp: (() => { let n = 0; const folder = () => ({ getFoldersByName: () => ({ hasNext: () => false }), createFolder: () => folder(),
      createFile: b => ({ getUrl: () => 'https://drive.example/file/d/' + 'F'.repeat(24) + pad(++n, 4) + '/view' }) });
    return { getFolderById: () => folder(), getFileById: () => ({ moveTo() {} }) }; })(),
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
  UrlFetchApp: { fetch: () => ({ getResponseCode: () => 500, getContentText: () => '' }) },
  ContentService: { createTextOutput: s => ({ setMimeType() { return this; }, text: s }), MimeType: { JSON: 'json' } },
  Utilities: {
    formatDate(d, tz, f) { const t = new Date(d.getTime() + 7 * 3600e3);
      const m = { yyyy: t.getUTCFullYear(), yy: pad(t.getUTCFullYear() % 100), MM: pad(t.getUTCMonth() + 1), M: t.getUTCMonth() + 1, dd: pad(t.getUTCDate()), d: t.getUTCDate(),
        HH: pad(t.getUTCHours()), mm: pad(t.getUTCMinutes()), ss: pad(t.getUTCSeconds()) };
      return f.replace(/yyyy|yy|MM|M|dd|d|HH|mm|ss/g, k => m[k]); },
    newBlob: (b, m, n) => ({ name: n }), base64Decode: s => s, getUuid: () => 'x'.repeat(36),
    base64EncodeWebSafe: s => String(s), computeDigest: () => 'd', DigestAlgorithm: { SHA_256: 1 },
  },
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8') + '\nthis.doPost = doPost;', sandbox);

const SESS = { thip: 'T'.repeat(48), oi: 'O'.repeat(48), deen: 'D'.repeat(48), big: 'B'.repeat(48) };
cache['s:' + SESS.thip] = JSON.stringify({ userId: 'U_THIP', name: 'Thipwon' });
cache['s:' + SESS.oi] = JSON.stringify({ userId: 'U_OI', name: 'อ้อย' });
cache['s:' + SESS.deen] = JSON.stringify({ userId: 'U_DEEN', name: 'ดีน' });
cache['s:' + SESS.big] = JSON.stringify({ userId: 'U_BIG', name: 'บิ๊ก' });
const call = (who, o) => JSON.parse(sandbox.doPost({ postData: { contents: JSON.stringify(Object.assign({ sess: SESS[who] }, o)) } }).text);

let pass = 0, fail = 0, row;
function ok(name, cond, extra) { if (cond) pass++; else { fail++; console.log('✗ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra) : '')); } }
const claimRow = id => book['ตั้งเบิก'].d.find(r => r[0] === id);
const expRows = () => book['ค่าใช้จ่าย'].getLastRow() - 1, buyRows = () => book['ซื้อ'].getLastRow() - 1;
const add = (who, o) => call(who, Object.assign({ action: 'claimAdd', image: 'aW1n', date: '2026-12-12', vendor: 'ร้าน', items: 'ของ', total: 100 }, o));

// ---- 1. ส่งเบิก + สิทธิ์
let r = add('deen', { vendor: 'ปั๊ม ปตท', items: 'ค่าน้ำมัน', total: 1000 }); const cDeen = r.id;
ok('พนักงานส่งเบิกได้', r.ok && /^CL\d{6}-001$/.test(r.id), r);
ok('สถานะเริ่มต้น รออนุมัติ', claimRow(cDeen)[9] === 'รออนุมัติ');
ok('หัวแท็บมี 26 คอลัมน์', book['ตั้งเบิก'].d[0].length === 26 && book['ตั้งเบิก'].d[0][25] === 'ลงที่');
ok('ไม่มีรูป = ไม่รับ', !call('deen', { action: 'claimAdd', total: 5, items: 'x' }).ok);
ok('ส่งซ้ำใบเดิม = ไม่รับ', add('deen', { vendor: 'ปั๊ม ปตท', items: 'ค่าน้ำมัน', total: 1000 }).dup === true);
ok('พนักงานอนุมัติไม่ได้', call('deen', { action: 'claimApprove', items: [{ id: cDeen, business: 'YANG Haus' }] }).code === 'role');
ok('พนักงานดูค้างจ่ายคืนไม่ได้', call('deen', { action: 'claimDue' }).code === 'role');
ok('พนักงานบันทึกจ่ายคืนไม่ได้', call('deen', { action: 'claimRepay', method: 'โอน', items: [{ id: cDeen, amount: 1 }] }).code === 'role');
ok('คนไม่มีสิทธิ์ส่งเบิกไม่ได้ + ถูกเพิ่มเป็น รออนุมัติ', add('big', {}).code === 'role' && book['ผู้ใช้'].d.some(x => x[0] === 'U_BIG' && x[2] === 'รออนุมัติ'));

r = add('thip', { vendor: 'โฮมโปร', items: 'แอร์หน้าร้าน', total: 30000, hasVat: true, invoiceNo: 'HP-001' }); const cAir = r.id;
ok('ผู้ดูแลส่งเบิกเองได้', r.ok, r);
r = add('oi', { vendor: 'alileeshop', items: 'ฟิล์มยืด x12', total: 556 }); const cFilm = r.id;
r = add('oi', { vendor: 'จีจี้ล้อซิ่ง', items: 'ล้อ 7712 17 4/100 x4', total: 9500 }); const cWheel = r.id;

// ---- 1ข. แก้ไขใบของตัวเองก่อนอนุมัติ
r = add('deen', { vendor: 'ร้านแก้', items: 'พิมพ์ผิด', total: 111, note: 'เดิม' }); const cEd = r.id;
r = call('deen', { action: 'claimEdit', id: cEd, total: 150, date: '2026-12-11', items: 'เทปกาว', vendor: 'ร้านแก้ 2', note: 'ผ่อน 3 งวด' });
ok('คนเบิกแก้ใบที่รออนุมัติได้', r.ok && r.total === 150 && r.newPhoto === false, r);
row = claimRow(cEd);
ok('ค่าใหม่ลงครบ รูปเดิมอยู่', row[7] === 150 && row[6] === 'เทปกาว' && row[5] === 'ร้านแก้ 2' && row[21] === 'ผ่อน 3 งวด' && sandbox.Utilities.formatDate(row[4], '', 'yyyy-MM-dd') === '2026-12-11' && /drive\.example/.test(row[8]) && row[9] === 'รออนุมัติ');
const oldPhoto = row[8];
r = call('deen', { action: 'claimEdit', id: cEd, total: 150, date: '2026-12-11', items: 'เทปกาว', vendor: 'ร้านแก้ 2', image: 'bmV3', hasVat: true, invoiceNo: 'INV-9' });
ok('ส่งรูปใหม่ = เปลี่ยนรูป + เลขใบกำกับ', r.ok && r.newPhoto && claimRow(cEd)[8] !== oldPhoto && claimRow(cEd)[19] === 'INV-9' && claimRow(cEd)[18] === true);
ok('แก้ใบของคนอื่นไม่ได้ (แม้เป็นผู้ดูแล)', /ของตัวเอง/.test(call('thip', { action: 'claimEdit', id: cEd, total: 1, items: 'x' }).error) && claimRow(cEd)[7] === 150);
ok('แก้ให้ยอดเป็น 0 ไม่ได้', !call('deen', { action: 'claimEdit', id: cEd, total: 0, items: 'x' }).ok);
ok('แก้แล้วซ้ำกับใบอื่น = ไม่ผ่าน', call('deen', { action: 'claimEdit', id: cEd, total: 1000, date: '2026-12-12', items: 'ค่าน้ำมัน', vendor: 'ปั๊ม ปตท' }).dup === true && claimRow(cEd)[7] === 150);
ok('คนไม่มีสิทธิ์แก้ไม่ได้', call('big', { action: 'claimEdit', id: cEd, total: 5, items: 'x' }).code === 'role');
// ลบใบของตัวเองก่อนอนุมัติ
r = add('deen', { vendor: 'ร้านลบ', items: 'ส่งผิด', total: 77 }); const cDel = r.id;
ok('ลบใบของคนอื่นไม่ได้ (แม้เป็นผู้ดูแล)', /ของตัวเอง/.test(call('thip', { action: 'claimCancel', id: cDel }).error) && claimRow(cDel)[9] === 'รออนุมัติ');
ok('คนไม่มีสิทธิ์ลบไม่ได้', call('big', { action: 'claimCancel', id: cDel }).code === 'role');
ok('คนเบิกลบใบที่รออนุมัติได้', call('deen', { action: 'claimCancel', id: cDel }).ok && claimRow(cDel)[9] === 'ยกเลิก' && /ผู้เบิกลบเอง/.test(claimRow(cDel)[16]));
ok('ใบที่ลบไม่ขึ้นในรายการของฉัน', !call('deen', { action: 'claimMine' }).items.some(c => c.id === cDel));
ok('ใบที่ลบไม่ขึ้นในรออนุมัติ', !call('thip', { action: 'claimPending' }).items.some(c => c.id === cDel));
ok('ลบซ้ำ / แก้ใบที่ลบแล้ว / อนุมัติใบที่ลบแล้ว = ไม่ได้', !call('deen', { action: 'claimCancel', id: cDel }).ok && !call('deen', { action: 'claimEdit', id: cDel, total: 5, items: 'x' }).ok && !call('thip', { action: 'claimApprove', items: [{ id: cDel, business: 'YANG Haus' }] }).ok);
r = add('deen', { vendor: 'ร้านลบ', items: 'ส่งผิด', total: 77 });
ok('ลบแล้วส่งใบเดิมใหม่ได้ เลขที่ไม่ซ้ำ', r.ok && r.id !== cDel && book['ตั้งเบิก'].d.filter(x => x[0] === r.id).length === 1, r);
call('deen', { action: 'claimCancel', id: r.id });
call('thip', { action: 'claimReject', id: cEd, reason: 'ทดสอบ' });
ok('ใบที่ตีกลับแล้ว แก้ไม่ได้', /แก้ไม่ได้/.test(call('deen', { action: 'claimEdit', id: cEd, total: 150, items: 'เทปกาว' }).error));

// ---- 2. รายการรออนุมัติ + ธงใบของตัวเอง
r = call('thip', { action: 'claimPending' });
ok('รออนุมัติ 4 ใบ', r.ok && r.items.length === 4 && r.total === 41056, r.total);
ok('Thipwon: ใบแอร์ล็อก own · ใบอื่นอนุมัติได้', r.items.find(c => c.id === cAir).lock === 'own' && r.items.find(c => c.id === cFilm).lock === '' && r.items.find(c => c.id === cDeen).lock === '');
const po = call('oi', { action: 'claimPending' }).items;
ok('อ้อย: ใบตัวเอง own · ใบดีน limited · ใบ Thipwon อนุมัติได้', po.find(c => c.id === cFilm).lock === 'own' && po.find(c => c.id === cDeen).lock === 'limited' && po.find(c => c.id === cAir).lock === '', po.map(c => c.lock));

// ---- 3. อนุมัติ: ห้ามอนุมัติใบตัวเอง + ตรวจทั้งชุดก่อนบันทึก
const e0 = expRows();
r = call('thip', { action: 'claimApprove', items: [{ id: cAir, business: 'YANG Haus', installments: 10 }] });
ok('Thipwon อนุมัติใบตัวเองไม่ได้', !r.ok && /ของตัวเองไม่ได้/.test(r.error), r);
r = call('oi', { action: 'claimApprove', items: [{ id: cFilm, business: 'YANG Haus' }] });
ok('อ้อย อนุมัติใบตัวเองไม่ได้', !r.ok && /ของตัวเองไม่ได้/.test(r.error), r);
r = call('oi', { action: 'claimApprove', items: [{ id: cDeen, business: 'YANG Haus' }] });
ok('อ้อย อนุมัติใบของดีนไม่ได้', !r.ok && /เฉพาะใบเบิกของเจ้าของ/.test(r.error) && claimRow(cDeen)[9] === 'รออนุมัติ', r);
r = call('oi', { action: 'claimApprove', items: [{ id: cAir, business: 'YANG Haus' }, { id: cDeen, business: 'YANG Haus' }] });
ok('อ้อย: ชุดที่มีใบของดีนปน = ไม่บันทึกทั้งชุด', !r.ok && claimRow(cAir)[9] === 'รออนุมัติ');
r = call('thip', { action: 'claimApprove', items: [{ id: cDeen, business: 'YANG Haus' }, { id: cAir, business: 'YANG Haus' }] });
ok('ชุดที่มีใบตัวเองปน = ไม่บันทึกทั้งชุด', !r.ok && expRows() === e0 && claimRow(cDeen)[9] === 'รออนุมัติ');
r = call('thip', { action: 'claimApprove', items: [{ id: cDeen }] });
ok('ไม่เลือกธุรกิจ = ไม่ผ่าน', !r.ok && /ธุรกิจ/.test(r.error));
[0, 1.5, 61, -2, 'abc'].forEach(n => ok('จำนวนงวด ' + n + ' = ไม่ผ่าน', !call('thip', { action: 'claimApprove', items: [{ id: cDeen, business: 'YANG Haus', installments: n }] }).ok));
ok('ยังไม่มีอะไรลงบัญชี', expRows() === e0 && buyRows() === 0);

r = call('thip', { action: 'claimApprove', items: [{ id: cDeen, business: 'ปริ้นเตอร์', category: 'อื่นๆ' }] });
ok('Thipwon อนุมัติใบดีน', r.ok && r.count === 1 && r.sum === 1000, r);
row = claimRow(cDeen);
ok('ใบดีน → ค้างจ่ายคืน ยังไม่จ่าย', row[9] === 'ค้างจ่ายคืน' && row[12] === '' && row[14] === '' && row[24] === 0 && row[23] === 1 && row[25] === 'ค่าใช้จ่าย');
ok('ผู้อนุมัติ + แถวอ้างอิง', row[15] === 'Thipwon' && row[17] === 'ค่าใช้จ่าย แถว ' + (e0 + 2), row[17]);
let ex = book['ค่าใช้จ่าย'].d[e0 + 1];
ok('ลงค่าใช้จ่ายเต็มยอด 1 แถว', expRows() === e0 + 1 && ex[4] === 1000 && ex[1] === 'ปริ้นเตอร์' && ex[8] === 'ปั๊ม ปตท');
ok('หมายเหตุบอกใบเบิก+ผู้เบิก+ผู้อนุมัติ', /ตั้งเบิก CL\d+-001 ผู้เบิก ดีน \| อนุมัติโดย Thipwon/.test(ex[10]), ex[10]);
ok('วันที่ลงบัญชี = วันที่ในใบเสร็จ', sandbox.Utilities.formatDate(ex[0], '', 'yyyy-MM-dd') === '2026-12-12');
ok('ใบที่อนุมัติแล้ว ลบไม่ได้', /ลบไม่ได้/.test(call('deen', { action: 'claimCancel', id: cDeen }).error) && claimRow(cDeen)[9] === 'ค้างจ่ายคืน');
ok('ใบที่อนุมัติแล้ว แก้ไม่ได้', /แก้ไม่ได้/.test(call('deen', { action: 'claimEdit', id: cDeen, total: 5, items: 'x' }).error) && claimRow(cDeen)[7] === 1000);
ok('อนุมัติซ้ำ = ไม่ผ่าน', !call('thip', { action: 'claimApprove', items: [{ id: cDeen, business: 'YANG Haus' }] }).ok && expRows() === e0 + 1);

r = call('oi', { action: 'claimApprove', items: [{ id: cAir, business: 'YANG Haus', category: 'สินทรัพย์ (คิดค่าเสื่อม ไม่หักกำไรทันที)', hasVat: true, installments: 10 }] });
ok('อ้อย อนุมัติใบแอร์ของ Thipwon ผ่อน 10 งวด', r.ok, r);
row = claimRow(cAir); ex = book['ค่าใช้จ่าย'].d[e0 + 2];
ok('ใบแอร์: 10 งวด ค้างจ่ายคืน', row[9] === 'ค้างจ่ายคืน' && row[23] === 10 && row[24] === 0 && row[15] === 'อ้อย' && row[18] === true);
ok('แอร์ลงบัญชีเต็ม 30,000 ครั้งเดียว + หมายเหตุผ่อน', ex[4] === 30000 && ex[5] === true && /บริษัทผ่อนคืน 10 งวด/.test(ex[10]) && ex[11] === 'HP-001');

r = call('thip', { action: 'claimApprove', items: [{ id: cWheel, target: 'buy' }, { id: cFilm, business: 'YANG Haus', category: 'ค่าแพ็ค' }] });
ok('Thipwon อนุมัติ 2 ใบของอ้อย (ซื้อ + ค่าใช้จ่าย)', r.ok && r.count === 2, r);
ok('ล้อลงแท็บ ซื้อ ธุรกิจ YANG Haus', buyRows() === 1 && book['ซื้อ'].d[1][1] === 'YANG Haus' && book['ซื้อ'].d[1][5] === 9500 && claimRow(cWheel)[25] === 'ซื้อ' && claimRow(cWheel)[17] === 'ซื้อ แถว 2');
ok('ฟิล์มลงค่าใช้จ่าย ค่าแพ็ค', expRows() === e0 + 3 && book['ค่าใช้จ่าย'].d[e0 + 3][2] === 'ค่าแพ็ค');

// กันลงซ้ำกับที่จดไว้แล้ว
r = add('deen', { date: '2026-12-01', vendor: 'ร้านเดิม', items: 'ซ้ำ', total: 999 });
ok('อนุมัติใบที่ซ้ำกับแถวบัญชีเดิม = ไม่ผ่าน', /ซ้ำกับที่ลงไว้แล้ว/.test(call('thip', { action: 'claimApprove', items: [{ id: r.id, business: 'YANG Haus' }] }).error));
ok('ตีกลับต้องมีเหตุผล', !call('thip', { action: 'claimReject', id: r.id }).ok);
ok('ตีกลับได้', call('thip', { action: 'claimReject', id: r.id, reason: 'จดไปแล้ว' }).ok && claimRow(r.id)[9] === 'ตีกลับ');

// ---- 4. ค้างจ่ายคืน
r = call('thip', { action: 'claimDue' });
ok('ค้างรวม 41,056 · 3 คน', r.ok && r.total === 41056 && r.people.length === 3, [r.total, r.people.length]);
ok('เรียงจากค้างมากไปน้อย', r.people[0].by === 'Thipwon' && r.people[0].due === 30000 && r.people[1].by === 'อ้อย' && r.people[1].due === 10056 && r.people[2].due === 1000);
const air = r.people[0].items[0];
ok('แอร์: งวดละ 3,000 จ่ายแล้ว 0/10', air.per === 3000 && air.inst === 10 && air.instPaid === 0 && air.due === 30000);
ok('claimPending บอกจำนวนค้างจ่ายคืน', call('oi', { action: 'claimPending' }).dueCount === 4);
ok('ดีนเห็นยอดที่บริษัทค้างคืนตัวเอง', call('deen', { action: 'claimMine' }).due === 1000);

// ---- 5. จ่ายคืน
const eBefore = expRows(), bBefore = buyRows();
ok('ไม่เลือกวิธีจ่าย = ไม่ผ่าน', !call('thip', { action: 'claimRepay', items: [{ id: cAir, amount: 3000 }] }).ok);
ok('ยอด 0 = ไม่ผ่าน', !call('thip', { action: 'claimRepay', method: 'โอน', items: [{ id: cAir, amount: 0 }] }).ok);
ok('จ่ายเกินยอดคงค้าง = ไม่ผ่าน', /เกินยอดคงค้าง/.test(call('thip', { action: 'claimRepay', method: 'โอน', items: [{ id: cAir, amount: 30000.5 }] }).error));
ok('รวมหลายคน = ไม่ผ่าน', /ทีละคน/.test(call('thip', { action: 'claimRepay', method: 'โอน', items: [{ id: cAir, amount: 3000 }, { id: cDeen, amount: 1000 }] }).error));
ok('ใบที่ยังรออนุมัติ จ่ายคืนไม่ได้', (() => { const x = add('deen', { vendor: 'ร้าน ข', total: 50 }); return /ค้างจ่ายคืน/.test(call('thip', { action: 'claimRepay', method: 'เงินสด', items: [{ id: x.id, amount: 50 }] }).error); })());
ok('ยังไม่มีแท็บ จ่ายคืน (ไม่มีอะไรถูกบันทึก)', !book['จ่ายคืน']);

r = call('thip', { action: 'claimRepay', method: 'โอน', payDate: '2026-12-29', slip: 'c2xpcA==', items: [{ id: cAir, amount: 3000 }] });
ok('จ่ายคืนงวดที่ 1 ของแอร์', r.ok && r.sum === 3000 && r.closed === 0 && r.slip === true, r);
row = claimRow(cAir);
ok('แอร์ยังค้าง จ่ายแล้ว 3,000', row[9] === 'ค้างจ่ายคืน' && row[24] === 3000 && row[12] === 'โอน' && /^PAY/.test(row[22]));
let rp = book['จ่ายคืน'].d[1];
ok('แท็บ จ่ายคืน 1 แถว', book['จ่ายคืน'].getLastRow() === 2 && rp[2] === 'Thipwon' && rp[4] === 3000 && rp[5] === 'โอน' && rp[7] === cAir + ':3000.00' && rp[8] === 'Thipwon', rp);
r = call('thip', { action: 'claimDue' });
ok('หลังงวด 1: ค้าง 27,000 งวด 1/10', r.people[0].due === 27000 && r.people[0].items[0].instPaid === 1 && r.total === 38056);
ok('จ่ายคืนล่าสุดขึ้น 1 รายการ', r.recent.length === 1 && r.recent[0].amount === 3000);

r = call('oi', { action: 'claimRepay', method: 'โอน', items: [{ id: cAir, amount: 4500 }] });
ok('จ่ายไม่เต็มงวด/เกินงวดได้ (1.5 งวด) + โอนไม่มีสลิป', r.ok && claimRow(cAir)[24] === 7500 && book['จ่ายคืน'].d[2][6] === 'ไม่มีสลิป');
ok('นับงวดปัดลง = 2/10', call('thip', { action: 'claimDue' }).people[0].items[0].instPaid === 2);
r = call('thip', { action: 'claimRepay', method: 'เงินสด', items: [{ id: cAir, amount: 22500 }] });
ok('จ่ายส่วนที่เหลือ → จ่ายคืนครบ', r.ok && r.closed === 1 && claimRow(cAir)[9] === 'จ่ายคืนครบ' && claimRow(cAir)[24] === 30000);
ok('ใบที่ครบแล้ว จ่ายซ้ำไม่ได้', !call('thip', { action: 'claimRepay', method: 'โอน', items: [{ id: cAir, amount: 1 }] }).ok);

r = call('thip', { action: 'claimRepay', method: 'โอน', items: [{ id: cFilm, amount: 556 }, { id: cWheel, amount: 9500 }] });
ok('จ่ายคืนอ้อย 2 ใบในครั้งเดียว', r.ok && r.count === 2 && r.closed === 2 && r.sum === 10056 && r.by === 'อ้อย', r);
ok('แท็บ จ่ายคืน 1 แถวต่อการโอน 1 ครั้ง', book['จ่ายคืน'].getLastRow() === 5 && book['จ่ายคืน'].d[4][4] === 10056);
ok('จ่ายคืนไม่ลงบัญชีซ้ำ', expRows() === eBefore && buyRows() === bBefore);
r = call('thip', { action: 'claimDue' });
ok('เหลือค้างเฉพาะดีน 1,000', r.total === 1000 && r.people.length === 1 && r.people[0].by === 'ดีน');
r = call('thip', { action: 'claimMine' });
ok('Thipwon เห็นใบแอร์ จ่ายคืนครบ 10/10', r.due === 0 && r.items[0].status === 'จ่ายคืนครบ' && r.items[0].instPaid === 10);

// ---- 6. เข้ากันได้กับของเดิม
ok('หน้าเก่าเรียก claimPay = บอกให้เปิดใหม่', /รุ่นเก่า/.test(call('thip', { action: 'claimPay', method: 'โอน', items: [{ id: cDeen, business: 'YANG Haus' }] }).error) && claimRow(cDeen)[9] === 'ค้างจ่ายคืน');
book = freshBook();
book['ตั้งเบิก'] = new Sheet('ตั้งเบิก', [['เลขที่', 'วันที่ส่ง', 'ผู้เบิก', 'userId', 'วันที่ในใบเสร็จ', 'ร้าน', 'รายละเอียด', 'ยอด', 'รูปใบเสร็จ', 'สถานะ', 'ธุรกิจ', 'ประเภท', 'วิธีจ่าย', 'สลิป', 'วันที่จ่าย', 'ผู้อนุมัติ', 'เหตุผลตีกลับ', 'แถวค่าใช้จ่าย'],
  ['CL261201-001', D('2026-12-01'), 'ดีน', 'U_DEEN', D('2026-12-01'), 'ร้าน', 'ของเก่า', 200, 'u', 'จ่ายแล้ว', 'YANG Haus', 'อื่นๆ', 'โอน', '', D('2026-12-02'), 'Thipwon', '', 'ค่าใช้จ่าย แถว 9']], 18);
r = call('deen', { action: 'claimMine' });
ok('แถวรุ่นเก่า "จ่ายแล้ว" อ่านเป็น จ่ายคืนครบ ไม่ค้าง', r.ok && r.items[0].status === 'จ่ายคืนครบ' && r.due === 0, r);
ok('แท็บรุ่นเก่า 18 คอลัมน์ ถูกเติมหัวเป็น 26 ไม่แตะข้อมูลเดิม', book['ตั้งเบิก'].cols === 26 && book['ตั้งเบิก'].d[0][23] === 'จำนวนงวด' && book['ตั้งเบิก'].d[0][17] === 'แถวค่าใช้จ่าย' && book['ตั้งเบิก'].d[1][9] === 'จ่ายแล้ว');
ok('รุ่นเก่าไม่ขึ้นในค้างจ่ายคืน', call('thip', { action: 'claimDue' }).total === 0);

console.log(fail ? '\nไม่ผ่าน ' + fail + ' ข้อ (ผ่าน ' + pass + ')' : 'ผ่านทั้งหมด ' + pass + ' ข้อ');
process.exit(fail ? 1 : 0);
