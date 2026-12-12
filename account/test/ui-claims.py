import asyncio, json, sys
from playwright.async_api import async_playwright
import os
PAGE = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'claim.html')
ADMIN = sys.argv[1] if len(sys.argv) > 1 else '1'
STUB = """
window.__calls = [];
window.liff = { init: async()=>{}, isLoggedIn: ()=>true, getIDToken: ()=>'tok', getDecodedIDToken: ()=>({sub:'U_THIP'}), isInClient: ()=>true };
const C = (o)=>Object.assign({sent:'2026-12-12',date:'2026-12-12',photo:'https://x/y',status:'รออนุมัติ',category:'อื่นๆ',method:'',paid:'',reason:'',hasVat:false,invNo:'',note:'',approver:'',ref:'',inst:1,paidAmt:0,due:0,instPaid:0,mine:false,lock:''},o,{per:(o.total/(o.inst||1))});
const state = { approved:false, repaid:false };
window.fetch = async (url, opt) => {
  const q = JSON.parse(opt.body); window.__calls.push(q);
  let r;
  const admin = %s;
  if (q.action==='whoami') r = {ok:true,userId:'U_THIP',name:'Thipwon',admin:admin,staff:!admin,sess:'s'};
  else if (q.action==='claimPending') r = {ok:true,total:10056,dueCount:state.approved?3:2,dueTotal:31000,business:['YANG Haus','ปริ้นเตอร์','ส่วนกลาง'],categories:['อุปกรณ์/วัสดุ','ค่าแพ็ค','อื่นๆ'],
     items: state.approved ? [C({id:'CL261212-003',by:'Thipwon',items:'ตู้เย็นหน้าร้าน',vendor:'โฮมโปร',total:20000,mine:true,lock:'own'})] :
       [C({id:'CL261212-001',by:'อ้อย',items:'ฟิล์มยืด x12',vendor:'alileeshop',total:556}),C({id:'CL261212-002',by:'อ้อย',items:'ล้อ 7712 17 4/100 x4',vendor:'จีจี้ล้อซิ่ง',total:9500}),C({id:'CL261212-003',by:'Thipwon',items:'ตู้เย็นหน้าร้าน',vendor:'โฮมโปร',total:20000,mine:true,lock:'own'})]};
  else if (q.action==='claimApprove') { state.approved=true; r = {ok:true,count:q.items.length,sum:10056}; }
  else if (q.action==='claimDue') r = {ok:true,total:state.repaid?28000:31000,
     people:[{key:'U_THIP',by:'Thipwon',due:state.repaid?27000:30000,items:[C({id:'CL261210-001',by:'Thipwon',items:'แอร์หน้าร้าน',vendor:'โฮมโปร',total:30000,status:'ค้างจ่ายคืน',inst:10,paidAmt:state.repaid?3000:0,due:state.repaid?27000:30000,instPaid:state.repaid?1:0,ref:'ค่าใช้จ่าย แถว 231'})]},
             {key:'U_DEEN',by:'ดีน',due:1000,items:[C({id:'CL261211-001',by:'ดีน',items:'ค่าน้ำมัน',vendor:'ปตท',total:1000,status:'ค้างจ่ายคืน',due:1000,ref:'ค่าใช้จ่าย แถว 230'})]}],
     recent: state.repaid?[{batch:'PAY1',date:'2026-12-29',by:'Thipwon',amount:3000,method:'โอน',claims:'CL261210-001:3000.00',recorder:'Thipwon'}]:[]};
  else if (q.action==='claimRepay') { state.repaid=true; r = {ok:true,count:1,closed:0,sum:3000,method:'โอน',slip:false,by:'Thipwon'}; }
  else if (q.action==='claimEdit') { state.edited=q; r = {ok:true,id:q.id,total:q.total,newPhoto:!!q.image}; }
  else if (q.action==='claimCancel') { state.deleted=true; r = {ok:true,id:q.id}; }
  else if (q.action==='claimMine') r = {ok:true,due:1000,items:[...(state.deleted?[]:[C({id:'CL261212-009',by:'ดีน',items:state.edited?state.edited.items:'เทปกาว',vendor:'ร้าน ก',note:'ผ่อน 3 งวด',total:state.edited?state.edited.total:120})]),C({id:'CL261211-001',by:'ดีน',items:'ค่าน้ำมัน',vendor:'ปตท',total:1000,status:'ค้างจ่ายคืน',due:1000}),C({id:'CL261205-001',by:'ดีน',items:'ค่าทางด่วน',total:60,status:'จ่ายคืนครบ',method:'เงินสด',paid:'2026-12-06'}),C({id:'CL261204-001',by:'ดีน',items:'ข้าว',total:80,status:'ตีกลับ',reason:'ไม่ใช่ค่าใช้จ่ายบริษัท'})]};
  else r = {ok:false,error:'?'};
  return { json: async()=>r };
};
""" % ('true' if ADMIN == '1' else 'false')
async def main():
    res = []
    def ok(n, c, x=''):
        res.append(c); print(('✓ ' if c else '✗ ') + n + ('' if c else ' → ' + str(x)))
    async with async_playwright() as p:
        b = await p.chromium.launch()
        pg = await b.new_page(viewport={'width': 390, 'height': 844})
        errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        await pg.route('**/sdk.js', lambda r: r.fulfill(body='', content_type='application/javascript'))
        await pg.add_init_script(STUB)
        await pg.goto('file://' + PAGE)
        await pg.wait_for_selector('#vMain:not(.hide)')
        calls = lambda: pg.evaluate('window.__calls')
        if ADMIN == '1':
            await pg.wait_for_selector('.cl')
            ok('ผู้ดูแลเห็น 3 แท็บ', await pg.locator('#tabs button').count() == 3 and await pg.is_visible('#tabDue'))
            ok('รออนุมัติ 3 ใบ', await pg.locator('.cl').count() == 3)
            own = pg.locator('#cl_CL261212-003')
            ok('ใบของตัวเอง: ไม่มีช่องติ๊ก + มีข้อความ', await own.locator('input[type=checkbox]').count() == 0 and 'อนุมัติเองไม่ได้' in await own.inner_text())
            ok('ยังไม่ติ๊ก = ไม่มีกล่องอนุมัติ', not await pg.is_visible('#apBox'))
            await pg.locator('#cl_CL261212-001 .top input').check()
            ok('ติ๊กแล้วยังไม่เลือกธุรกิจ = ปุ่มกดไม่ได้', await pg.is_disabled('#btnApprove') and 'ธุรกิจ' in await pg.inner_text('#apWarn'))
            await pg.locator('#cl_CL261212-001 .biz').nth(1).locator('button').first.click()
            ok('เลือกธุรกิจแล้วกดได้', await pg.is_enabled('#btnApprove'))
            await pg.locator('#cl_CL261212-002 .biz').first.locator('button').nth(1).click()
            ok('เลือก ซื้อของมาขาย = ซ่อนธุรกิจ/ประเภท + ติ๊กให้', await pg.locator('#cl_CL261212-002 select').count() == 0 and await pg.locator('#cl_CL261212-002 .top input').is_checked())
            await pg.fill('#inst_CL261212-002', '0')
            ok('งวด 0 = ปุ่มกดไม่ได้', await pg.is_disabled('#btnApprove'))
            await pg.fill('#inst_CL261212-002', '5')
            ok('งวด 5 = บอกงวดละ 1,900', 'งวดละ 1,900.00' in await pg.inner_text('#instH_CL261212-002') and await pg.is_enabled('#btnApprove'))
            ok('ปุ่มเขียนว่ายังไม่จ่ายคืน', 'ยังไม่จ่ายคืน' in await pg.inner_text('#btnApprove'))
            await pg.screenshot(path='/tmp/ui_approve.png', full_page=True)
            await pg.click('#btnApprove')
            await pg.wait_for_selector('.msg.ok')
            sent = [c for c in await calls() if c['action'] == 'claimApprove'][0]['items']
            ok('ส่งอนุมัติ 2 ใบ ถูกค่า', sent == [{'id': 'CL261212-001', 'target': 'exp', 'business': 'YANG Haus', 'category': 'อื่นๆ', 'hasVat': False, 'installments': 1},
                                              {'id': 'CL261212-002', 'target': 'buy', 'business': '', 'category': 'อื่นๆ', 'hasVat': False, 'installments': 5}], sent)
            ok('ไม่มีการเรียก claimPay แบบเก่า', not [c for c in await calls() if c['action'] == 'claimPay'])
            await pg.click('#tabDue')
            await pg.wait_for_selector('.dl')
            ok('ยอดค้างรวม', '31,000.00' in await pg.inner_text('#dueTotal'))
            ok('แยก 2 คน', await pg.locator('#dueList .card').count() == 2)
            amt = pg.locator('#dueList .dl').first.locator('input[type=number]')
            ok('ใบผ่อน เสนอยอด 1 งวด = 3,000', await amt.input_value() == '3000.00')
            ok('ใบไม่ผ่อน เสนอทั้งยอด = 1,000', await pg.locator('#dueList .dl').nth(1).locator('input[type=number]').input_value() == '1000.00')
            await pg.locator('#dueList .dl').first.locator('input[type=checkbox]').check()
            await pg.locator('#dueList .dl').nth(1).locator('input[type=checkbox]').check()
            ok('ติ๊ก 2 คน = เตือน กดไม่ได้', 'ทีละคน' in await pg.inner_text('#payWarn') and await pg.is_disabled('#btnPay'))
            await pg.locator('#dueList .dl').nth(1).locator('input[type=checkbox]').uncheck()
            await amt.fill('99999')
            ok('ยอดเกินคงค้าง = กดไม่ได้', await pg.is_disabled('#btnPay'))
            await amt.fill('3000')
            ok('ยังไม่เลือกวิธีจ่าย = กดไม่ได้', await pg.is_disabled('#btnPay'))
            await pg.click('#mTransfer')
            ok('พร้อมบันทึก', await pg.is_enabled('#btnPay') and '3,000.00' in await pg.inner_text('#btnPay'))
            await pg.screenshot(path='/tmp/ui_due.png', full_page=True)
            await pg.click('#btnPay')
            await pg.wait_for_selector('.msg.ok')
            rp = [c for c in await calls() if c['action'] == 'claimRepay'][0]
            ok('ส่งจ่ายคืนถูกค่า', rp['items'] == [{'id': 'CL261210-001', 'amount': 3000}] and rp['method'] == 'โอน', rp)
            ok('หลังจ่าย: งวด 1/10 คงค้าง 27,000', 'ผ่อนคืน 1/10 งวด' in await pg.inner_text('#dueList') and '28,000.00' in await pg.inner_text('#dueTotal'))
            ok('จ่ายคืนล่าสุดขึ้น', 'CL261210-001:3000.00' in await pg.inner_text('#recentList'))
            await pg.click('#tabMine')
            await pg.wait_for_selector('#mineList .li')
            ok('แท็บเบิกเองใช้ได้', await pg.is_visible('#pMine') and not await pg.is_visible('#pDue'))
        else:
            await pg.wait_for_selector('#mineList .li')
            ok('พนักงานไม่เห็นแท็บผู้ดูแล', not await pg.is_visible('#tabs'))
            t = await pg.inner_text('#mineList')
            ok('สถานะครบ 4 แบบ', all(x in t for x in ['รออนุมัติ', 'ค้างจ่ายคืน', 'จ่ายคืนครบ', 'ตีกลับ']))
            ok('บอกยอดที่บริษัทค้างคืน', 'บริษัทค้างจ่ายคืน 1,000.00' in await pg.inner_text('#mineDue'))
            ok('พนักงานไม่ได้เรียก action ผู้ดูแล', not [c for c in await calls() if c['action'] in ('claimPending', 'claimDue')])
            ok('ปุ่ม แก้ไข/ลบ มีเฉพาะใบที่รออนุมัติ', await pg.locator('#mineList button:has-text("แก้ไข")').count() == 1 and await pg.locator('#mineList button:text-is("ลบ")').count() == 1)
            await pg.screenshot(path='/tmp/ui_mine.png', full_page=True)
            await pg.click('#mineList button:has-text("แก้ไข")')
            ok('กดแก้ไข = ค่าเดิมขึ้นฟอร์ม', await pg.is_visible('#form') and await pg.input_value('#fTotal') == '120.00' and await pg.input_value('#fItems') == 'เทปกาว' and await pg.input_value('#fNote') == 'ผ่อน 3 งวด' and 'บันทึกการแก้ไข' in await pg.inner_text('#btnSend'))
            await pg.fill('#fTotal', '150'); await pg.fill('#fItems', 'เทปกาว 2 ม้วน')
            await pg.screenshot(path='/tmp/ui_edit.png', full_page=True)
            await pg.click('#btnSend'); await pg.wait_for_selector('.msg.ok')
            ed = [c for c in await calls() if c['action'] == 'claimEdit'][0]
            ok('ส่งแก้ไขถูกค่า ไม่ส่งรูปใหม่', ed['id'] == 'CL261212-009' and ed['total'] == 150 and ed['items'] == 'เทปกาว 2 ม้วน' and ed['image'] == '' and ed['note'] == 'ผ่อน 3 งวด', ed)
            ok('ไม่มีการส่งใบใหม่ซ้ำ', not [c for c in await calls() if c['action'] == 'claimAdd'])
            ok('หลังแก้: รายการแสดงค่าใหม่ + ฟอร์มปิด', '150.00' in await pg.inner_text('#mineList') and not await pg.is_visible('#form') and 'แก้ไขแล้ว' in await pg.inner_text('#msg'))
            await pg.click('#mineList button:text-is("ลบ")')
            ok('กดลบครั้งแรก = ยังไม่ลบ ขึ้นปุ่มยืนยัน', not [c for c in await calls() if c['action'] == 'claimCancel'] and await pg.is_visible('#mineList button:has-text("ยืนยันลบ")'))
            await pg.click('#mineList button:has-text("ยืนยันลบ")'); await pg.wait_for_selector('.msg.ok')
            ok('ยืนยันลบ = ใบหายจากรายการ', [c for c in await calls() if c['action'] == 'claimCancel'][0]['id'] == 'CL261212-009' and 'CL261212-009' not in await pg.inner_text('#mineList'))
        ok('ไม่มี error ในหน้า', not errs, errs)
        # หน้าจดบัญชี: คำเตือนเงินบริษัท
        if ADMIN == '1':
            src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'index.html'), encoding='utf-8').read()
            ok('index.html มีคำเตือนเงินบริษัท + ลิงก์ไปเบิกเงิน', 'เงินบริษัทเท่านั้น' in src and "CLAIM_LIFF+'?mode=mine'" in src)
        await b.close()
    print('ผ่าน %d / %d' % (sum(res), len(res)))
    sys.exit(0 if all(res) else 1)
asyncio.run(main())
