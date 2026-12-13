import {HISTORY_FIELDS,HISTORY_RESULTS,FAILURE_REASONS,visitRange} from '../src/request-history.js';
import {defaultTeams,teamLabel,validateTeams} from '../functions/lib/directory.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {composeMailto} from '../src/mail-recipients.js';
import {buildMailDocument,buildDraftEmail} from '../src/mail-document.js';
import {publicRoster} from '../src/public-roster.js';
import ExcelJS from 'exceljs';
import {createSeetecWorkbook} from '../src/seetec-export.js';
import {createApplicantWorkbook,createDetailedWorkbook} from '../src/xlsx-export.js';
const tick=()=>new Promise(resolve=>setTimeout(resolve,5));
const base={company:'검증회사',visit_date:'2026-10-15',purpose:'회의',team:'공무팀',gate:'서문',name:'가상방문자',birth:'1990-01-23',phone:'010-0000-0000',plate:'=formula',vehicle_type:'승용',vehicle_name:'캐스퍼',role:'운전자',shoes:'280',lunch:'미신청',reviewer:'',version:1,created:'2026-10-15T00:00:00Z'};
async function setup({draft=null,blocked=false,own=false,defaultCompany=true}={}){
 const dom=new JSDOM(readFileSync('public/index.html','utf8'),{url:'https://permit.example',runScripts:'outside-only',pretendToBeVisual:true}),w=dom.window,d=w.document;
 w.eval(readFileSync('src/notification-ui.js','utf8').replace('export function createNotificationUI','function createNotificationUI'));
 w.structuredClone=structuredClone;w.defaultTeams=defaultTeams;w.teamLabel=teamLabel;w.validateTeams=validateTeams;w.eval(readFileSync('src/directory-ui.js','utf8').replace(/^import .*?;\n/gm,'').replace('export function createDirectoryUI','function createDirectoryUI').replace('export {defaultTeams,teamLabel};',''));
 const NativeDate=w.Date;w.Date=class extends NativeDate{constructor(...args){super(...(args.length?args:['2026-10-15T03:00:00Z']));}};
 let notificationClock=Date.now();const intervals=[];w.Date.now=()=>notificationClock;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};w.HTMLDialogElement.prototype.close=function(){this.open=false;};w.confirm=()=>true;w.setInterval=(fn,ms)=>{intervals.push({fn,ms});return 0;};
 const realTimer=w.setTimeout.bind(w);w.setTimeout=(fn,ms)=>ms===350?realTimer(fn,0):0;w.Blob=Blob;
 if(draft)w.sessionStorage.setItem('permit-draft',JSON.stringify(draft));if(blocked)Object.defineProperty(w,'sessionStorage',{get(){throw Error('blocked');}});
 let signed=false,recipient='test@example.com',blob,directoryVersion=0,directoryRecords=structuredClone(defaultTeams),notifyHook=null,requestNotificationResults={},notifyResult={results:[{team:'관리팀',channel:'sms',status:'sent'},{team:'관리팀',channel:'email',status:'sent'}]};const calls=[],notifications=[];
 let records=[{...base,id:'one',status:'현장 제출',own,author_name:'최초 작성자'},{...base,id:'two',name:'예시방문자',status:'발주처 제출'},{...base,id:'three',name:'테스트방문자',status:'승인 완료'}];
 w.URL.createObjectURL=value=>{blob=value;return 'blob:test';};w.URL.revokeObjectURL=()=>{};w.HTMLAnchorElement.prototype.click=function(){};
 w.composeMailto=composeMailto;w.buildMailDocument=buildMailDocument;w.buildDraftEmail=buildDraftEmail;
 w.loadApplicantExcel=()=>Promise.resolve({createApplicantWorkbook,createDetailedWorkbook,createSeetecWorkbook});
 w.createPermitAPI=()=>({api:async(path,data)=>{
  if(path==='directory'){if(data&&!signed)throw Error('관리자만 수정');if(data){directoryRecords=structuredClone(data.teams);directoryVersion++;calls.push({path,data});}return {teams:structuredClone(directoryRecords),version:directoryVersion};}
  if(path==='notify'){notifications.push(data);if(notifyHook)return await notifyHook(data);return structuredClone(requestNotificationResults[data.request_id]||notifyResult);}
  if(path==='session')return {reviewer:signed};
  if(path==='login'){if(data.password!=='test-password')throw Error('비밀번호가 맞지 않습니다.');signed=true;return {};}
  if(path==='logout'){signed=false;return {};}
  if(path==='requests'&&!data)return records.map(row=>signed||row.own?{...row}:{id:row.id,...publicRoster(row)});
  if(path==='requests'){calls.push({path,data:structuredClone(data)});records.push(...data.items.map((row,index)=>({...row,own:true,author_name:data.author_name,id:'new'+index,status:'승인 대기',reviewer:'',version:1,created:'2026-10-15T01:00:00Z'})));return {count:data.items.length,ids:data.items.map((_,i)=>'new'+i),queue_id:'q'.repeat(20)};}
  if(path==='owner-update'){
   const row=records.find(r=>r.id===data.id);if(!row?.own||!['승인 대기','현장 제출'].includes(row.status)||row.delivery_at)throw Error('본인 승인 대기만 수정할 수 있습니다.');calls.push({path,data:structuredClone(data)});Object.assign(row,data,{modified_by:data.reviewer,modified_at:'2026-10-16T00:00:00Z',version:row.version+1});return {};
  }
  if(path==='owner-delete'){
   if(data.items.some(i=>!records.find(r=>r.id===i.id)?.own))throw Error('본인 신청만 삭제');calls.push({path,data:structuredClone(data)});records=records.filter(r=>!data.items.some(i=>i.id===r.id));return {};
  }
  if(path==='approval'){
   const row=records.find(r=>r.id===data.id);if(!row||(!signed&&!row.own)||(data.stage==='final_approved'&&!signed))throw Error('권한이 없습니다.');if(row[data.stage])throw Error('이미 처리된 단계');
   calls.push({path,data:structuredClone(data)});row[data.stage]={by:signed?data.reviewer:row.author_name,at:'2026-10-15T03:04:05Z'};row.version++;if(data.stage==='final_approved')row.status='승인 완료';return {};
  }
  if(!signed)throw Error('관리자 로그인이 필요합니다.');
  if(path==='settings'){if(data)recipient=data.recipient;return {recipient};}
  if(path==='update'){calls.push({path,data:structuredClone(data)});const index=records.findIndex(row=>row.id===data.id);if(index<0||records[index].version!==data.version)throw Error('다른 담당자가 변경했습니다.');records[index]={...records[index],...data,version:data.version+1};return {};}
  if(path==='bulk'){calls.push({path,data:structuredClone(data)});for(const item of data.items){const row=records.find(row=>row.id===item.id);if(!row||row.version!==item.version)throw Error('선택 내역이 변경되었습니다.');}
   for(const item of data.items){const row=records.find(row=>row.id===item.id);if(data.action==='delete')records=records.filter(row=>row.id!==item.id);else{row.version++;row.reviewer=data.reviewer;if(data.action==='approve'){row.status='승인 완료';row.final_approved={by:data.reviewer,at:'2026-10-15T03:04:05Z'};}if(data.action==='delivered')row.delivery_at='2026-10-15T02:00:00Z';}}return {};}
 }});
 Object.assign(w,{HISTORY_FIELDS,HISTORY_RESULTS,FAILURE_REASONS,visitRange});
 w.eval(readFileSync('src/app.js','utf8').replace("import {HISTORY_FIELDS,HISTORY_RESULTS,FAILURE_REASONS,visitRange} from './request-history.js';",'').replace("import {createNotificationUI} from './notification-ui.js';",'').replace("import {createDirectoryUI,defaultTeams,teamLabel} from './directory-ui.js';",'').replace("import {createPermitAPI} from './firebase-api.js';",'').replace("import {composeMailto} from './mail-recipients.js';",'').replace("import {buildMailDocument,buildDraftEmail} from './mail-document.js';",'').replace("import('/xlsx-export.js')",'loadApplicantExcel()'));await tick();d.querySelector('#authorName').value='테스트 작성자';d.querySelector('[name=lunch]').value='미신청';if(defaultCompany)d.querySelector('[name=company]').value='검증회사';
 const enter=(key,value,index=0)=>{const input=d.querySelectorAll(`[name="${key}"]`)[index];input.value=key==='team'&&!defaultTeams.some(t=>t.name===value)?'관리팀':value;input.dispatchEvent(new w.Event('input',{bubbles:true}));return input;};
 const login=async()=>{await d.querySelector('#login').onclick();d.querySelector('#password').value='test-password';await d.querySelector('#loginForm').onsubmit({preventDefault(){}});await tick();};
 const change=(id,value)=>{d.querySelector('#'+id).value=value;d.querySelector('#'+id).dispatchEvent(new w.Event('change',{bubbles:true}));};
 const submit=()=>{
  for(const id of ['privacyCollection','privacyThirdParty']){
   const input=d.getElementById(id);
   if(!input.checked)input.click();
  }
  return d.querySelector('#requestForm').onsubmit({preventDefault(){}});
 };
 return {dom,w,d,calls,enter,login,change,submit,advanceNotificationClock:ms=>{notificationClock+=ms;},runNotificationPoll:async()=>{intervals.find(i=>i.ms===5000)?.fn();await tick();},getBlob:()=>blob,records:()=>records,notifications,setNotifyResult:value=>{notifyResult=value;},setRequestNotifyResult:(id,value)=>{requestNotificationResults[id]=value;},setNotifyHook:value=>{notifyHook=value;}};
}
test('one screen and two statuses; public names are visible while original birth and privileged controls are hidden',async()=>{
 const {dom,d}=await setup();try{assert.equal(d.querySelector('#requestPanel').hidden,false);assert.equal(d.querySelector('#adminControls').hidden,true);assert.equal(d.querySelector('#adminSettings').hidden,true);assert.equal(d.querySelectorAll('[data-select]').length,0);assert.equal(d.querySelectorAll('[data-edit]').length,0);assert.ok(d.querySelector('#list').textContent.includes('가상방문*'));assert.ok(!d.querySelector('#list').textContent.includes('1990-01-23'));assert.deepEqual([...d.querySelector('#statusFilter').options].map(option=>option.textContent),['전체','승인 대기','승인 완료']);assert.ok(!d.querySelector('#list').textContent.includes('현장 제출'));}finally{dom.window.close();}
});
test('new submissions require two independent consents and offer a confirmed staff input mode',async()=>{
 const {dom,d}=await setup();try{
  const byId=id=>d.getElementById(id);
  assert.equal(byId('submit').disabled,true);
  byId('privacyCollection').click();assert.equal(byId('submit').disabled,true);
  byId('privacyThirdParty').click();assert.equal(byId('submit').disabled,false);
  assert.equal(byId('privacySelfMode').checked,true);
  byId('privacyStaffMode').click();
  assert.equal(byId('privacyCollection').checked,false);
  assert.equal(byId('privacyThirdParty').checked,false);
  assert.equal(byId('submit').disabled,true);
  assert.equal(byId('privacyInputHelp').hidden,false);
  assert.match(byId('privacyCollectionLabel').textContent,/방문자의.*확인했습니다/);
  assert.match(byId('privacyThirdPartyLabel').textContent,/방문자의.*확인했습니다/);
  const disclosure=d.querySelector('[aria-controls="privacyCollectionNotice"]');
  disclosure.click();
  assert.equal(byId('privacyCollectionNotice').hidden,false);
  assert.equal(disclosure.getAttribute('aria-expanded'),'true');
  byId('privacyCollection').click();
  byId('privacyThirdParty').click();
  assert.equal(byId('submit').disabled,false);
  byId('privacySelfMode').click();
  assert.equal(byId('submit').disabled,true);
  assert.equal(byId('privacyInputHelp').hidden,true);
  assert.equal(byId('privacyPolicyLink').getAttribute('href'),'/privacy.html');
 }finally{dom.window.close();}
});
test('visitor form can collapse without losing input and administrator editing opens it',async()=>{
 const {dom,d,login,enter}=await setup();try{
  const content=d.querySelector('#entryContent'),toggle=d.querySelector('#entryToggle');
  assert.equal(content.hidden,false);
  enter('purpose','임시 입력');
  toggle.click();assert.equal(content.hidden,true);
  toggle.click();assert.equal(content.hidden,false);
  assert.equal(d.querySelector('#people [name=purpose]').value,'임시 입력');
  await login();assert.equal(content.hidden,true);
  d.querySelector('[data-details=one]').click();
  d.querySelector('[data-edit=one]').click();
  assert.equal(content.hidden,false);assert.equal(toggle.hidden,true);
  d.querySelector('#cancelEdit').click();assert.equal(content.hidden,true);
  toggle.click();assert.equal(d.querySelector('#people [name=purpose]').value,'임시 입력');
 }finally{dom.window.close();}
});
test('numeric input autoformats, auto-saves and submits without manual draft commands',async()=>{
 const {dom,w,d,enter,calls,submit}=await setup();try{enter('purpose','테스트');enter('team','테스트팀');enter('name','가상방문자');assert.equal(enter('birth','19900123').value,'1990-01-23');assert.equal(enter('phone','01000000000').value,'010-0000-0000');await tick();assert.equal(JSON.parse(w.sessionStorage.getItem('permit-draft'))[0].birth,'1990-01-23');assert.match(d.querySelector('#draftStatus').textContent,/자동 임시저장됨/);assert.equal(d.querySelector('#privacyApplicantName').textContent,'가상방문자');assert.equal(d.querySelector('#authorLine').hidden,true);await submit();assert.equal(calls[0].data.author_name,'가상방문자');assert.equal(calls[0].data.items[0].phone,'010-0000-0000');assert.equal(w.sessionStorage.getItem('permit-draft'),null);assert.equal(d.querySelector('[name="name"]').value,'');assert.match(d.querySelector('#list').textContent,/미처리/);}finally{dom.window.close();}
});
test('passenger selection clears and disables vehicle fields and saves them blank',async()=>{
 const {dom,w,d,calls,submit}=await setup({draft:[base]});
 try{
  const role=d.querySelector('[name="role"]');
  const vehicleFields=['plate','vehicle_type','vehicle_name'].map(name=>d.querySelector('[name="'+name+'"]'));
  const selectRole=value=>{role.value=value;role.dispatchEvent(new w.Event('change',{bubbles:true}));};
  selectRole('동승자');
  assert.ok(vehicleFields.every(input=>input.disabled&&input.value===''));
  selectRole('운전자');
  assert.ok(vehicleFields.every(input=>!input.disabled));
  assert.equal(vehicleFields[1].value,'승용');
  selectRole('동승자');
  await submit();
  const {plate,vehicle_type,vehicle_name}=calls.find(call=>call.path==='requests').data.items[0];
  assert.deepEqual([plate,vehicle_type,vehicle_name],['','','']);
 }finally{dom.window.close();}
});

test('old tab drafts restore automatically with per-person visit details',async()=>{
 const saved=[{...base,purpose:'회의'},{...base,name:'다른방문자',purpose:'점검',team:'안전팀',gate:'정문',visit_date:'2026-10-16'}];const {dom,d}=await setup({draft:saved});try{assert.equal(d.querySelectorAll('.person').length,2);assert.equal(d.querySelectorAll('[name="purpose"]')[1].value,'점검');assert.equal(d.querySelectorAll('[name="gate"]')[1].value,'정문');assert.match(d.querySelector('#draftStatus').textContent,/복원/);}finally{dom.window.close();}
});
test('missing or invalid fields are shown above submit and focused',async()=>{
 const {dom,d,enter,submit,calls}=await setup();try{await submit();assert.equal(d.activeElement.name,'purpose');assert.match(d.querySelector('#formError').textContent,/방문목적/);assert.ok(d.querySelector('#formError').compareDocumentPosition(d.querySelector('.form-actions'))&4);enter('purpose','테스트');enter('team','팀');enter('name','가상방문자');enter('birth','19900230');enter('phone','01000000000');await submit();assert.equal(d.activeElement.name,'birth');enter('birth','19900123');enter('phone','01012');await submit();assert.equal(d.activeElement.name,'phone');assert.equal(calls.length,0);}finally{dom.window.close();}
});
test('per-person fields, vehicle selector and maximum ten visitors',async()=>{
 const {dom,d,enter,submit,calls}=await setup();try{enter('purpose','회의');enter('team','공무팀');enter('name','방문자1');enter('birth','19900123');enter('phone','01000000000');d.querySelector('#add').click();enter('purpose','점검',1);enter('team','안전팀',1);enter('name','방문자2',1);enter('lunch','중식신청',1);enter('birth','19800229',1);enter('phone','01000000001',1);enter('gate','정문',1);enter('visit_date','2026-10-16',1);enter('visit_end_date','2026-10-16',1);assert.deepEqual([...d.querySelector('[name="vehicle_type"]').options].map(o=>o.value),['승용','승합']);await submit();assert.equal(calls[0].data.items[1].purpose,'점검');assert.equal(calls[0].data.items[1].gate,'정문');for(let i=0;i<12;i++)d.querySelector('#add').click();assert.equal(d.querySelectorAll('.person').length,10);}finally{dom.window.close();}
});
test('blocked storage reports failure without discarding typed input',async()=>{
 const {dom,d,enter}=await setup({blocked:true});try{enter('name','보존할 내용');await tick();assert.equal(d.querySelector('[name="name"]').value,'보존할 내용');assert.match(d.querySelector('#draftStatus').textContent,/자동 임시저장 불가/);}finally{dom.window.close();}
});
test('admin selects and approves multiple rows, requires operator name and supports cancel',async()=>{
 const {dom,w,d,login,calls}=await setup();try{await login();assert.equal(d.querySelector('#adminControls').hidden,false);d.querySelector('[data-select="one"]').click();d.querySelector('[data-select="two"]').click();await d.querySelector('#approve').onclick();assert.equal(calls.length,0);assert.equal(d.activeElement.id,'reviewer');d.querySelector('#reviewer').value='담당자';w.confirm=()=>false;await d.querySelector('#approve').onclick();assert.equal(calls.length,0);w.confirm=()=>true;await d.querySelector('#approve').onclick();assert.equal(calls[0].data.action,'approve');assert.equal(calls[0].data.items.length,2);assert.equal(d.querySelectorAll('[data-approval=final_approved]:checked').length,3);assert.equal(d.querySelector('#selectedCount').textContent,'0명 선택 · 최대 10명');}finally{dom.window.close();}
});
test('mail opening alone never marks delivered; explicit sent confirmation records all selected rows',async()=>{
 const {dom,d,login,calls}=await setup();try{await login();d.querySelector('#reviewer').value='담당자';d.querySelector('[data-select="one"]').click();await d.querySelector('#mail').onclick();assert.equal(d.querySelector('#mailDialog').open,true);assert.match(d.querySelector('#mailBody').value,/가상방문자/);assert.equal(calls.length,0);await d.querySelector('#recordMail').onclick();assert.equal(calls[0].data.action,'delivered');assert.equal(d.querySelector('#mailDialog').open,false);assert.match(d.querySelector('#list').textContent,/10/);}finally{dom.window.close();}
});
test('administrator deletion requires confirmation and clears selected rows',async()=>{
 const {dom,w,d,login,calls}=await setup();try{await login();d.querySelector('#reviewer').value='담당자';d.querySelector('[data-select="one"]').click();w.confirm=()=>false;await d.querySelector('#delete').onclick();assert.equal(calls.length,0);w.confirm=()=>true;await d.querySelector('#delete').onclick();assert.equal(calls[0].data.action,'delete');assert.equal(d.querySelector('[data-record="one"]'),null);}finally{dom.window.close();}
});
test('dialog editor retains unsaved edits across refresh and cancellation restores applicant draft',async()=>{
 const {dom,w,d,login,enter,calls,submit}=await setup();try{enter('name','작성중 방문자');await tick();await login();d.querySelector('[data-details=one]').click();d.querySelector('[data-edit="one"]').click();assert.ok(d.querySelector('#recordEditorHost #requestForm'));assert.equal(d.querySelector('#formHome #requestForm'),null);enter('purpose','수정된 회의');await d.querySelector('#refresh').onclick();assert.equal(d.querySelector('[name="purpose"]').value,'수정된 회의');assert.equal(d.querySelector('#recordDialog').open,true);d.querySelector('#cancelEdit').click();assert.equal(d.querySelector('[name="name"]').value,'작성중 방문자');d.querySelector('[data-details=one]').click();d.querySelector('[data-edit="one"]').click();d.querySelector('#reviewer').value='담당자';enter('purpose','최종 수정');await submit();assert.equal(calls[0].path,'update');assert.equal(calls[0].data.purpose,'최종 수정');assert.equal(d.querySelectorAll('.inline-editor-row').length,0);assert.equal(JSON.parse(w.sessionStorage.getItem('permit-draft'))[0].name,'작성중 방문자');}finally{dom.window.close();}
});
test('admin workbook keeps phone zeros and literal values; logout removes original birth and admin controls',async()=>{
 const {dom,d,login,getBlob}=await setup();try{
  await login();await d.querySelector('#downloadExcel').onclick();const book=new ExcelJS.Workbook();await book.xlsx.load(await getBlob().arrayBuffer());const sheet=book.worksheets[0];assert.equal(sheet.getCell('E2').value,'010-0000-0000');assert.equal(sheet.getCell('F2').value,'=formula');assert.equal(sheet.getCell('F2').type,ExcelJS.ValueType.String);
  d.querySelector('[data-select="one"]').click();await d.querySelector('#login').onclick();assert.equal(d.querySelector('#adminControls').hidden,true);assert.ok(!d.querySelector('#list').textContent.includes('1990-01-23'));assert.equal(d.querySelector('#mailBody').value,'');assert.equal(d.querySelectorAll('[data-select]').length,0);
 }finally{dom.window.close();}
});
test('status and search filters clear selections and map legacy statuses without rewriting data',async()=>{
 const {dom,d,login,change,records}=await setup();try{await login();assert.ok(d.querySelector('.roster-table thead #selectAll'));assert.equal(d.querySelector('.bulk-toolbar #selectAll'),null);assert.equal(d.querySelectorAll('[data-select]:checked').length,0);d.querySelector('[data-select="one"]').click();change('statusFilter','승인 대기');assert.equal(d.querySelectorAll('[data-record]').length,2);assert.equal(d.querySelector('#selectedCount').textContent,'0명 선택 · 최대 10명');d.querySelector('[data-details=two]').click();assert.match(d.querySelector('#recordDetails').textContent,/기존 전달 기록/);assert.equal(records()[0].status,'현장 제출');assert.equal(records()[1].status,'발주처 제출');change('statusFilter','승인 완료');assert.equal(d.querySelectorAll('[data-record]').length,1);}finally{dom.window.close();}
});

test('visit periods validate ordering, filter inclusive dates and survive edit, email and detailed Excel',async()=>{
 const {dom,w,d,enter,submit,calls,login,change,getBlob,records}=await setup({draft:[{...base,visit_date:'2026-10-20',visit_end_date:'2026-10-23'}]});
 try{
  assert.equal(d.querySelector('[name="visit_date"]').type,'date');assert.equal(d.querySelector('[name="visit_end_date"]').type,'date');
  enter('visit_end_date','2026-10-19');await submit();assert.equal(calls.length,0);assert.equal(d.activeElement.name,'visit_end_date');assert.match(d.querySelector('#formError').textContent,/같거나 이후/);
  enter('visit_end_date','2026-10-23');await submit();assert.equal(calls[0].data.items[0].visit_end_date,'2026-10-23');
  change('dateFilter','2026-10-22');assert.equal(d.querySelectorAll('[data-record]').length,1);assert.equal(d.querySelector('.roster-date-full').textContent,'10/20~10/23');assert.equal(d.querySelector('.roster-date-compact').textContent,'10/20~23');assert.equal(d.querySelector('.roster-date-compact').title,'2026-10-20 ~ 2026-10-23');
  change('dateFilter','2026-10-24');assert.equal(d.querySelectorAll('[data-record]').length,0);
  change('dateFilter','2026-10-23');await login();d.querySelector('#reviewer').value='담당자';d.querySelector('[data-select]').click();await d.querySelector('#mail').onclick();assert.match(d.querySelector('#mailPreview').textContent,/2026-10-20 ~ 2026-10-23/);
  await d.querySelector('#downloadDetailedExcel').onclick();const book=new ExcelJS.Workbook();await book.xlsx.load(await getBlob().arrayBuffer());assert.equal(book.worksheets[0].getCell('C2').value,'2026-10-23');
  d.querySelector('[data-select]').closest('[data-record]').querySelector('[data-details]').click();d.querySelector('[data-edit]').click();assert.equal(d.querySelector('[name="visit_end_date"]').value,'2026-10-23');enter('visit_end_date','2026-10-25');await submit();assert.equal(records().find(r=>r.id==='new0').visit_end_date,'2026-10-25');
 }finally{dom.window.close();}
});
test('legacy drafts and records use a same-day end; starting date changes keep same-day visits aligned',async()=>{
 const {dom,w,d,login,change}=await setup({draft:[{...base}]});try{
  assert.equal(d.querySelector('[name="visit_end_date"]').value,base.visit_date);
  const start=d.querySelector('[name="visit_date"]');start.value='2026-10-21';start.dispatchEvent(new w.Event('change',{bubbles:true}));assert.equal(d.querySelector('[name="visit_end_date"]').value,'2026-10-21');
  await login();d.querySelector('[data-select]').closest('[data-record]').querySelector('[data-details]').click();d.querySelector('[data-edit]').click();assert.equal(d.querySelector('[name="visit_end_date"]').value,base.visit_date);
  change('dateFilter','2026-10-16');assert.equal(d.querySelectorAll('[data-record]').length,1); // unsaved editor remains visible
 }finally{dom.window.close();}
});

test('one author is required per submission and is saved with every visitor',async()=>{
 const {dom,d,submit,calls,enter}=await setup({draft:[{...base},{...base,name:'다른 방문자'}]});try{
  d.querySelector('#authorName').value='';await submit();assert.equal(d.activeElement.id,'authorName');assert.equal(calls.length,0);
  d.querySelector('#authorName').value='최초 작성 담당';await submit();assert.equal(calls[0].data.author_name,'최초 작성 담당');assert.equal(calls[0].data.items.length,2);assert.equal(calls[0].data.privacy_consent.proxy,true);
 }finally{dom.window.close();}
});
test('applicant edit and confirmed deletion reuse stored author without processor input',async()=>{
 const {dom,w,d,submit,calls,enter,records}=await setup({own:true});try{
  assert.equal(d.querySelector('#mail').hidden,true);assert.equal(d.querySelector('#adminActor').hidden,true);
  d.querySelector('[data-select]').closest('[data-record]').querySelector('[data-details]').click();d.querySelector('[data-edit]').click();assert.ok(d.querySelector('#recordEditorHost #requestForm'));enter('purpose','본인 수정');await submit();assert.equal(calls[0].data.reviewer,'최초 작성자');assert.equal(records()[0].author_name,'최초 작성자');
  d.querySelector('[data-select]').click();w.confirm=()=>false;await d.querySelector('#delete').onclick();assert.equal(calls.length,1);w.confirm=()=>true;await d.querySelector('#delete').onclick();assert.equal(calls[1].path,'owner-delete');assert.equal(d.querySelector('[data-record="one"]'),null);
 }finally{dom.window.close();}
});
test('delivered and approved own applications remain visible but cannot be selected or edited',async()=>{
 const {dom,d,records}=await setup({own:true});try{
  records()[0].delivery_at='2026-10-16T00:00:00Z';await d.querySelector('#refresh').onclick();assert.equal(d.querySelectorAll('[data-edit]').length,0);assert.equal(d.querySelectorAll('[data-select]').length,0);d.querySelector('[data-details=one]').click();assert.match(d.querySelector('#recordDialog').textContent,/관리자에게 문의/);
 }finally{dom.window.close();}
});

test('row deletion requires confirmation while author search remains available',async()=>{
 const {dom,w,d,calls,records}=await setup({own:true});try{
  d.querySelector('#search').value='최초 작성자';await d.querySelector('#refresh').onclick();assert.equal(d.querySelectorAll('[data-record]').length,1);
  d.querySelector('[data-details=one]').click();const click=()=>d.querySelector('#recordActions').onclick({target:d.querySelector('[data-delete="one"]')});w.confirm=()=>false;await click();assert.equal(calls.length,0);w.confirm=()=>true;await click();assert.equal(calls[0].path,'owner-delete');assert.equal(records().length,2);
 }finally{dom.window.close();}
});
test('unowned requests cannot expose edit/delete actions or personal information',async()=>{
 const {dom,d}=await setup();try{assert.equal(d.querySelectorAll('.roster-table thead th:not([colspan])').length,16);assert.equal(d.querySelectorAll('[data-edit],[data-delete]').length,0);assert.equal(d.querySelector('#ownerHelp').hidden,false);assert.match(d.querySelector('#ownerHelp').textContent,/이전 신청/);}finally{dom.window.close();}
});

test('site map toggles independently of applicant draft, list refresh and administrator mode',async()=>{
 const {dom,d,enter,login}=await setup();try{
  const button=d.querySelector('#siteMapToggle'),panel=d.querySelector('#siteMapPanel'),image=d.querySelector('#siteMapImage');
  assert.equal(d.querySelector('.gate-maps').firstElementChild,d.querySelector('#contactsToggle'));assert.equal(button.previousElementSibling.id,'contactsToggle');
  assert.equal(d.querySelectorAll('.gate-maps a[target="_blank"]').length,2);
  assert.equal(panel.hidden,true);assert.equal(image.getAttribute('src'),null);
  enter('name','작성 중 방문자');button.click();
  assert.equal(panel.hidden,false);assert.equal(button.getAttribute('aria-expanded'),'true');
  assert.equal(image.getAttribute('src'),'/site-location-map.png');
  await d.querySelector('#refresh').onclick();
  assert.equal(panel.hidden,false);assert.equal(d.querySelector('[name="name"]').value,'작성 중 방문자');
  button.click();assert.equal(panel.hidden,true);assert.equal(button.getAttribute('aria-expanded'),'false');
  await login();button.click();assert.equal(panel.hidden,false);
  image.dispatchEvent(new dom.window.Event('error'));assert.equal(d.querySelector('#siteMapError').hidden,false);
  button.click();button.click();assert.equal(d.querySelector('#siteMapError').hidden,true);
  image.dispatchEvent(new dom.window.Event('load'));assert.equal(image.hidden,false);
  d.querySelector('#siteMapClose').click();assert.equal(panel.hidden,true);assert.equal(button.getAttribute('aria-expanded'),'false');assert.equal(d.activeElement,button);
  button.click();assert.equal(panel.hidden,false);assert.equal(d.querySelector('[name="name"]').value,'작성 중 방문자');
  d.querySelector('#siteMapClose').focus();d.querySelector('#siteMapClose').click();assert.equal(panel.hidden,true);
 }finally{dom.window.close();}
});

 test('download controls and handlers are administrator-only',async()=>{
 const {dom,d,getBlob,login}=await setup({own:true});try{
  assert.equal(d.querySelector('#applicantDownload').hidden,true);assert.equal(d.querySelector('#adminSettings').hidden,true);
  await d.querySelector('#downloadOwn').onclick();await d.querySelector('#downloadOwnExcel').onclick();await d.querySelector('#downloadExcel').onclick();assert.equal(d.querySelector('#download'),null);assert.equal(getBlob(),undefined);
  await login();assert.equal(d.querySelector('#adminSettings').hidden,false);await d.querySelector('#downloadExcel').onclick();const book=new ExcelJS.Workbook();await book.xlsx.load(await getBlob().arrayBuffer());assert.ok(book.worksheets[0].getColumn(3).values.includes('예시방문자'));
 }finally{dom.window.close();}
});
test('anonymous user without owned rows cannot export public rows as applicant CSV',async()=>{
 const {dom,d,getBlob}=await setup();try{
  assert.equal(d.querySelector('#applicantDownload').hidden,true);
  await d.querySelector('#downloadOwn').onclick();assert.equal(getBlob(),undefined);
  assert.equal(d.querySelector('#download'),null);assert.equal(getBlob(),undefined);
 }finally{dom.window.close();}
});

test('applicant edits without entering processor name and retains original author',async()=>{
 const {dom,d,enter,submit,calls}=await setup({own:true});try{
  assert.equal(d.querySelector('#adminActor').hidden,true);d.querySelector('[data-details=one]').click();d.querySelector('[data-edit="one"]').click();assert.equal(d.querySelector('#cancelEdit').hidden,false);enter('name','김진동');await submit();assert.equal(calls[0].data.reviewer,'최초 작성자');assert.equal(calls[0].path,'owner-update');
 }finally{dom.window.close();}
});
test('administrator saves multiple recipient settings and displays the same recipient list for submission',async()=>{
 const {dom,d,login}=await setup();try{
  await login();d.querySelector('#recipient').value='first@example.com,second@example.com';await d.querySelector('#settingsForm').onsubmit({preventDefault(){}});
  d.querySelector('#reviewer').value='담당자';d.querySelector('[data-select="one"]').click();await d.querySelector('#mail').onclick();assert.match(d.querySelector('#mailRecipient').textContent,/first@example.com,second@example.com/);
 }finally{dom.window.close();}
});

test('applicant can edit after administrator corrects visitor name without changing author',async()=>{
 const {dom,d,login,enter,submit,records}=await setup({own:true});try{
  await login();d.querySelector('#reviewer').value='관리자';d.querySelector('[data-details=one]').click();d.querySelector('[data-edit="one"]').click();enter('name','김진동');await submit();
  assert.equal(records().find(r=>r.id==='one').author_name,'최초 작성자');
  await d.querySelector('#login').onclick();d.querySelector('#reviewer').value='최초 작성자';d.querySelector('[data-details=one]').click();d.querySelector('[data-edit="one"]').click();
  assert.equal(d.querySelector('[name="name"]').value,'김진동');enter('purpose','신청자가 다시 수정한 방문목적');await submit();
  assert.equal(records().find(r=>r.id==='one').purpose,'신청자가 다시 수정한 방문목적');
 }finally{dom.window.close();}
});

test('weekly unified roster keeps sixteen columns, masks others and preserves full administrator view',async()=>{
 const {dom,d,login,records}=await setup({own:true});try{
  assert.equal(d.querySelectorAll('.roster-table thead th:not([colspan])').length,16);assert.equal(d.querySelectorAll('[data-record]').length,3);assert.match(d.querySelector('#weekLabel').textContent,/2026-10-12 ~ 2026-10-18/);
  const other=d.querySelector('[data-record="two"]');assert.match(other.textContent,/19\*\*-\*\*-\*\*/);assert.equal(other.querySelector('.roster-phone-full').getAttribute('aria-label'),'010-0000-****');assert.ok(!other.textContent.includes('1990-01-23'));assert.equal(d.querySelector('[data-record="one"] .roster-phone-full').getAttribute('aria-label'),'010-0000-0000');
  records().push({...base,id:'spanning',visit_date:'2026-10-18',visit_end_date:'2026-10-20',status:'승인 대기'});await d.querySelector('#refresh').onclick();assert.ok(d.querySelector('[data-record="spanning"]'));
  d.querySelector('#weekNext').click();assert.ok(d.querySelector('[data-record="spanning"]'));assert.equal(d.querySelector('[data-record="one"]'),null);
  d.querySelector('#weekCurrent').click();await login();assert.ok(d.querySelector('[data-record="two"]').textContent.includes('1990-01-23'));assert.equal(d.querySelectorAll('.roster-table thead th:not([colspan])').length,16);
 }finally{dom.window.close();}
});

test('detailed Excel export is administrator-only and includes only filtered detailed records',async()=>{
 const {dom,d,login,change,getBlob}=await setup({own:true});try{
  await d.querySelector('#downloadDetailedExcel').onclick();assert.equal(getBlob(),undefined);
  await login();change('statusFilter','승인 완료');await d.querySelector('#downloadDetailedExcel').onclick();
  const book=new ExcelJS.Workbook();await book.xlsx.load(await getBlob().arrayBuffer());const sheet=book.worksheets[0];
  assert.equal(sheet.columnCount,22);assert.equal(sheet.getCell('G2').value,'테스트방문자');assert.ok(!sheet.getColumn(7).values.includes('예시방문자'));
  assert.equal(d.querySelector('#download'),null);assert.equal(d.querySelector('#downloadDetailedExcel').disabled,false);
 }finally{dom.window.close();}
});

test('header sorting toggles dates and Korean names without changing selected records or export order',async()=>{
 const {dom,d,login,records,getBlob}=await setup();try{
  await login();records()[0].visit_date='2026-10-13';records()[1].visit_date='2026-10-14';records()[2].visit_date='2026-10-15';await d.querySelector('#refresh').onclick();
  const ids=()=>[...d.querySelectorAll('[data-record]')].map(r=>r.dataset.record);
  assert.deepEqual(ids(),['three','two','one']);d.querySelector('[data-select="one"]').click();
  d.querySelector('.roster-table thead [data-sort="visit_date"]').click();assert.deepEqual(ids(),['one','two','three']);assert.equal(d.querySelector('[data-select="one"]').checked,true);assert.equal(d.querySelector('[data-sort-heading="visit_date"]').getAttribute('aria-sort'),'ascending');
  d.querySelector('.roster-table thead [data-sort="name"]').click();assert.deepEqual(ids(),['one','two','three']);
  d.querySelector('.roster-table thead [data-sort="name"]').click();assert.deepEqual(ids(),['three','two','one']);assert.equal(d.querySelector('[data-select="one"]').checked,true);
  await d.querySelector('#downloadExcel').onclick();const book=new ExcelJS.Workbook();await book.xlsx.load(await getBlob().arrayBuffer());assert.equal(book.worksheets[0].getCell('C2').value,'테스트방문자');
  d.querySelector('.mobile-sort [data-sort="name"]').click();assert.deepEqual(ids(),['one','two','three']);assert.ok(d.querySelector('.roster-table thead #selectAll'));assert.equal(d.querySelector('.bulk-toolbar #selectAll'),null);
 }finally{dom.window.close();}
});

test('header checkbox selects visible eligible records, supports mixed state, and clears without a toolbar checkbox',async()=>{
 const {dom,d,login}=await setup();try{
  assert.equal(d.querySelector('#selectAll').hidden,true);await login();const header=d.querySelector('.roster-table thead #selectAll');assert.equal(header.hidden,false);assert.equal(d.querySelector('.bulk-toolbar input[type=checkbox]'),null);
  header.click();assert.equal(d.querySelectorAll('[data-select]:checked').length,3);assert.equal(header.checked,true);header.click();assert.equal(d.querySelectorAll('[data-select]:checked').length,0);
  d.querySelector('[data-select=one]').click();assert.equal(header.indeterminate,true);header.click();assert.equal(d.querySelectorAll('[data-select]:checked').length,0);
 }finally{dom.window.close();}
});

test('roster displays purpose, vehicle name, shoes and approval status; approval remains admin-only',async()=>{
 const {dom,d,login,calls,records}=await setup({own:true});try{
  const headers=[...d.querySelectorAll('.roster-table thead th')].map(x=>x.textContent.trim());assert.ok(headers.includes('방문목적'));assert.ok(headers.includes('가이수'));for(const key of ['gaisu_requested','gaisu_approved','final_approved'])assert.ok(d.querySelector('.roster-table thead [data-sort='+key+']'));assert.ok(headers.includes('안전화'));assert.ok(headers.includes('차명'));
  assert.equal(d.querySelector('[data-record="one"] [data-label="방문목적"]').textContent,'회의');
  records()[0].purpose='정기 설비 점검 및 안전 교육';
  await d.querySelector('#refresh').onclick();
  const purpose=d.querySelector('[data-record="one"] .purpose-preview');
  assert.equal(purpose.textContent,'정기 설비 점검…');assert.equal(purpose.title,'정기 설비 점검 및 안전 교육');assert.equal(d.querySelector('[data-record="one"] [data-approval=final_approved]').checked,false);
  assert.equal(d.querySelector('#approve').hidden,true);await d.querySelector('#approve').onclick();assert.equal(calls.length,0);
  await login();d.querySelector('#reviewer').value='승인 담당자';d.querySelector('[data-select="one"]').click();await d.querySelector('#approve').onclick();assert.equal(calls[0].data.action,'approve');assert.equal(d.querySelector('[data-record="one"] [data-approval=final_approved]').checked,true);assert.match(d.querySelector('[data-record="one"] [data-label="최종 승인"]').textContent,/승인 담당자/);
  const approved=d.querySelector('[data-record="one"] .final-approval-cell');
  assert.equal(approved.querySelector('strong').textContent,'✓ 승인 담당자');
  const finalTime=d.querySelector('[data-record="one"] .final-approval-cell time');
  assert.equal(finalTime.textContent,'10/15 12:04');assert.match(finalTime.title,/12:04:05/);
  d.querySelector('[data-details="one"]').click();assert.match(d.querySelector('#recordDetails').textContent,/승인 담당자.*12:04:05/);
 }finally{dom.window.close();}
});

test('mail preview copies HTML plus plain fallback and downloads an unsent table email without marking delivery',async()=>{
 const {dom,w,d,login,calls,getBlob}=await setup();try{
  await d.querySelector('#downloadMail').onclick();assert.equal(getBlob(),undefined);
  await login();d.querySelector('#reviewer').value='가상 담당자';d.querySelector('[data-select=one]').click();await d.querySelector('#mail').onclick();
  assert.equal(d.querySelectorAll('#mailPreview th').length,9);assert.match(d.querySelector('#mailPreview').textContent,/현장 출입신청 요청/);
  let copied;w.ClipboardItem=class{constructor(data){this.data=data;}};Object.defineProperty(w.navigator,'clipboard',{configurable:true,value:{write:async items=>{copied=items[0].data;}}});
  await d.querySelector('#copyMail').onclick();assert.match(await copied['text/html'].text(),/<table/);assert.match(await copied['text/plain'].text(),/가상방문자/);assert.match(d.querySelector('#mailError').textContent,/표 포함 본문/);
  await d.querySelector('#downloadMail').onclick();assert.match(await getBlob().text(),/X-Unsent: 1/);assert.equal(calls.length,0);
  Object.defineProperty(w.navigator,'clipboard',{configurable:true,value:{writeText:async text=>{copied=text;}}});w.ClipboardItem=undefined;await d.querySelector('#copyMail').onclick();assert.match(copied,/가상방문자/);assert.match(d.querySelector('#mailError').textContent,/텍스트로 복사/);
  await d.querySelector('#login').onclick();assert.equal(d.querySelector('#mailPreview').innerHTML,'');assert.equal(d.querySelector('#mailBody').value,'');
 }finally{dom.window.close();}
});

test('gate column sorts ascending and descending on desktop and mobile without losing selection',async()=>{
 const {dom,d,login,records}=await setup();try{
  await login();records()[0].gate='정문';records()[1].gate='서문';records()[2].gate='정문';await d.querySelector('#refresh').onclick();
  d.querySelector('[data-select=one]').click();d.querySelector('.roster-table thead [data-sort=gate]').click();const gates=()=>[...d.querySelectorAll('[data-record] [data-label=출입위치]')].map(x=>x.textContent);
  assert.deepEqual(gates(),['서문','정문','정문']);assert.equal(d.querySelector('[data-sort-heading=gate]').getAttribute('aria-sort'),'ascending');
  d.querySelector('.mobile-sort [data-sort=gate]').click();assert.deepEqual(gates(),['정문','정문','서문']);assert.equal(d.querySelector('[data-select=one]').checked,true);assert.equal(d.querySelector('[data-sort-heading=gate]').getAttribute('aria-sort'),'descending');
  const headings=[...d.querySelectorAll('.roster-table thead th')].map(x=>x.textContent);assert.ok(headings[9].includes('방문목적'));assert.ok(headings[10].includes('출입위치'));assert.equal(headings[11],'가이수');
 }finally{dom.window.close();}
});

test('mail app launches a short empty-body link before clipboard completes and auto-copies the HTML table',async()=>{
 const {dom,w,d,login,calls}=await setup();try{
  await login();d.querySelector('#reviewer').value='담당자';d.querySelector('[data-select=one]').click();await d.querySelector('#mail').onclick();
  let finish,copied,launched;w.ClipboardItem=class{constructor(data){this.data=data;}};Object.defineProperty(w.navigator,'clipboard',{configurable:true,value:{write:items=>{copied=items[0].data;return new Promise(resolve=>{finish=resolve;});}}});
  w.HTMLAnchorElement.prototype.click=function(){launched=this.href;assert.ok(this.isConnected);};
  const pending=d.querySelector('#openMail').onclick();assert.ok(launched.startsWith('mailto:'));assert.ok(launched.length<500);assert.equal(new URL(launched).searchParams.has('body'),false);assert.match(await copied['text/html'].text(),/<table/);assert.equal(calls.length,0);
  finish();await pending;assert.match(d.querySelector('#mailError').textContent,/自動|자동 복사/);
 }finally{dom.window.close();}
});

test('lunch selection is required, saved per visitor and sortable with a legacy marker',async()=>{
 const {dom,d,enter,submit,calls}=await setup({own:true});try{
  d.querySelector('[name=lunch]').value='';enter('purpose','점검');enter('team','팀');enter('name','새 신청');enter('birth','19900123');enter('phone','01000000000');await submit();assert.equal(calls.length,0);assert.equal(d.activeElement.name,'lunch');
  enter('lunch','중식신청');await submit();assert.equal(calls[0].data.items[0].lunch,'중식신청');assert.equal(d.querySelector('[data-record=new0] [data-label=점심신청]').textContent,'신청');
  d.querySelector('.roster-table thead [data-sort=lunch]').click();assert.equal(d.querySelector('[data-sort-heading=lunch]').getAttribute('aria-sort'),'ascending');d.querySelector('.mobile-sort [data-sort=lunch]').click();assert.equal(d.querySelector('[data-sort-heading=lunch]').getAttribute('aria-sort'),'descending');
 }finally{dom.window.close();}
});
test('applicant checks own first two approval stages and sees immutable actor and Korean timestamp; final is admin-only',async()=>{
 const {dom,w,d,login,calls,records}=await setup({own:true});try{
  const control=stage=>d.querySelector('[data-record=one] [data-approval='+stage+']');
  assert.equal(control('gaisu_requested').disabled,false);assert.equal(control('gaisu_approved').disabled,false);assert.equal(control('final_approved').disabled,true);assert.equal(d.querySelector('[data-record=two] [data-approval=gaisu_requested]').disabled,true);
  w.confirm=()=>false;control('gaisu_requested').click();await tick();assert.equal(calls.length,0);
  w.confirm=()=>true;control('gaisu_requested').click();await tick();await tick();assert.equal(calls[0].path,'approval');assert.equal(calls[0].data.stage,'gaisu_requested');assert.equal(control('gaisu_requested').checked,true);assert.equal(control('gaisu_requested').disabled,true);assert.match(d.querySelector('[data-record=one] [data-label="가이수 신청"]').textContent,/최초 작성자/);assert.match(d.querySelector('[data-record=one] time').textContent,/12:04:05/);
  control('gaisu_approved').click();await tick();await tick();assert.ok(records()[0].gaisu_approved);await login();d.querySelector('#reviewer').value='최종 담당자';control('final_approved').click();await tick();await tick();assert.equal(records()[0].status,'승인 완료');assert.equal(records()[0].final_approved.by,'최종 담당자');assert.equal(control('final_approved').checked,true);
 }finally{dom.window.close();}
});


test('grouped approval header sorts each stage by completion and audit time in applicant and admin views',async()=>{
 const {dom,d,login,records}=await setup();try{
  const group=d.querySelector('.roster-table thead .approval-group');assert.equal(group.textContent,'가이수');assert.equal(group.colSpan,3);assert.equal(group.scope,'colgroup');
  assert.equal(d.querySelectorAll('.roster-table thead tr').length,2);assert.equal(d.querySelectorAll('.roster-table thead tr:first-child th[rowspan="2"]').length,13);
  const ids=()=>[...d.querySelectorAll('[data-record]')].map(r=>r.dataset.record);
  for(const admin of [false,true]){
   if(admin)await login();
   for(const stage of ['gaisu_requested','gaisu_approved','final_approved']){
    for(const row of records()){row.status='승인 대기';delete row[stage];}
    records()[0][stage]={by:'처리자',at:'2026-10-15T03:00:00Z'};records()[1][stage]={by:'처리자',at:'2026-10-14T03:00:00Z'};
    await d.querySelector('#refresh').onclick();if(admin)d.querySelector('[data-select=one]').click();
    d.querySelector('.roster-table thead [data-sort='+stage+']').click();assert.deepEqual(ids(),['three','two','one']);assert.equal(d.querySelector('[data-sort-heading='+stage+']').getAttribute('aria-sort'),'ascending');
    d.querySelector('.mobile-sort [data-sort='+stage+']').click();assert.deepEqual(ids(),['one','two','three']);assert.equal(d.querySelector('[data-sort-heading='+stage+']').getAttribute('aria-sort'),'descending');
    if(admin)assert.equal(d.querySelector('[data-select=one]').checked,true);
   }
  }
  // A legacy approval without a timestamp still sorts as complete.
  for(const row of records())delete row.final_approved;records()[2].status='승인 완료';await d.querySelector('#refresh').onclick();
  assert.equal(ids()[0],'three');
 }finally{dom.window.close();}
});


test('contact menu precedes map, shows two contacts and only admins can save synced team options',async()=>{
 const {dom,d,login,calls}=await setup();try{
  const team=d.querySelector('[name=team]');assert.equal(team.tagName,'SELECT');assert.equal(team.options[1].textContent,'관리팀 이재훈, 김성석');assert.ok(!team.textContent.includes('@'));assert.ok(!team.textContent.includes('010-'));
  await d.querySelector('#contactsToggle').onclick();assert.equal(d.querySelector('#contactsDialog').open,true);assert.equal(d.querySelectorAll('#contactsBody tr').length,11);assert.equal(d.querySelector('#editContacts').hidden,true);assert.match(d.querySelector('#contactsBody').textContent,/이재훈/);assert.match(d.querySelector('#contactsBody').textContent,/sskim07@gsenc.com/);
  await login();assert.equal(d.querySelector('#editContacts').hidden,false);d.querySelector('#editContacts').click();const inputs=d.querySelectorAll('#contactsBody tr:first-child input');inputs[1].value='새 담당자';await d.querySelector('#contactsForm').onsubmit({preventDefault(){}});assert.equal(calls.at(-1).path,'directory');assert.match(d.querySelector('[name=team]').options[1].textContent,/새 담당자, 김성석/);assert.match(d.querySelector('#contactsMessage').textContent,/저장/);
 }finally{dom.window.close();}
});
test('submission routes the saved IDs and separates registration from partial notification failure and retry',async()=>{
 const {dom,d,enter,submit,notifications,setNotifyResult}=await setup();try{
  setNotifyResult({results:[{team:'관리팀',channel:'sms',status:'sent'},{team:'관리팀',channel:'email',status:'failed',message:'메일 연결 필요',retryable:true}]});
  enter('purpose','회의');enter('team','관리팀');enter('name','가상방문자');enter('birth','19900101');enter('phone','01000000000');await submit();
  assert.equal(notifications.length,1);assert.equal(notifications[0].ids[0],'new0');assert.equal(d.querySelector('[name=name]').value,'');assert.match(d.querySelector('#notificationResult').textContent,/신청은 저장/);assert.match(d.querySelector('#notificationResult').textContent,/이메일: 메일 연결 필요/);assert.equal(d.querySelector('#retryNotifications').hidden,false);
  setNotifyResult({results:[{team:'관리팀',channel:'sms',status:'sent'},{team:'관리팀',channel:'email',status:'sent'}]});await d.querySelector('#retryNotifications').onclick();assert.equal(notifications.length,2);assert.match(d.querySelector('#notificationResult').textContent,/문자 발송 요청이 접수/);assert.match(d.querySelector('#notificationResult').textContent,/이메일 발송 요청 접수 완료/);assert.equal(d.querySelector('#retryNotifications').hidden,false);
 }finally{dom.window.close();}
});

test('SMS-only success never reports that email was sent',async()=>{
 const {dom,d,enter,submit,setNotifyResult}=await setup();try{setNotifyResult({results:[{team:'관리팀',channel:'sms',status:'sent'}]});enter('purpose','점검');enter('team','관리팀');enter('name','가상방문자');enter('birth','19900101');enter('phone','01000000000');await submit();assert.match(d.querySelector('#notificationResult').textContent,/문자 발송 요청이 접수/);assert.ok(!d.querySelector('#notificationResult').textContent.includes('이메일'));assert.equal(d.querySelector('#retryNotifications').hidden,false);}finally{dom.window.close();}
});


test('scheduled notification stays pending without claiming delivery or showing an error',async()=>{
 const {dom,d,w,enter,submit,setNotifyResult,notifications,login}=await setup();try{setNotifyResult({results:[{team:'담당자',channel:'sms',status:'pending',retryable:true,message:'문자 발송 대기 중입니다. GitHub 예약 실행은 수십 분 지연될 수 있습니다.'}]});enter('purpose','점검');enter('team','관리팀');enter('name','가상방문자');enter('birth','19900101');enter('phone','01000000000');await submit();assert.match(d.querySelector('#notificationResult').textContent,/발송 대기/);assert.ok(!d.querySelector('#notificationResult').classList.contains('notification-error'));assert.equal(notifications[0].queue_id,'q'.repeat(20));assert.equal(JSON.parse(w.sessionStorage.getItem('permit-pending-notifications')).queue_id,'q'.repeat(20));assert.equal(d.querySelector('#retryNotifications').textContent,'알림 발송 결과 확인');assert.match(d.querySelector('#notificationResult').textContent,/수십 분/);assert.equal(d.querySelector('#notificationManual').hidden,true);await login();assert.equal(d.querySelector('#notificationManual').hidden,false);assert.match(d.querySelector('#notificationManual a').href,/actions\/workflows\/notify-queue.yml$/);}finally{dom.window.close();}
});


test('editing and roster notification lookup query the selected request rather than the last submission',async()=>{
 const {dom,d,enter,submit,notifications,setNotifyResult,setRequestNotifyResult,calls,login}=await setup({own:true});try{
  setNotifyResult({results:[{team:'최근 신청',channel:'sms',status:'pending',retryable:true,message:'최근 건은 아직 대기'}]});enter('purpose','회의');enter('team','관리팀');enter('name','다른 신규 방문자');enter('birth','19900101');enter('phone','01000000000');await submit();
  setRequestNotifyResult('one',{updated_at:'2026-10-15T03:00:00Z',results:[{team:'선택 팀',recipient:'선택 담당자',channel:'sms',status:'sent',delivery_status:'delivered',delivery_message:'선택 건 발송 성공'}]});
  d.querySelector('[data-details=one]').click();d.querySelector('[data-edit=one]').click();await tick();assert.equal(notifications.at(-1).request_id,'one');assert.ok(!d.querySelector('#notificationResult').textContent.includes('최근 건은 아직 대기'));await d.querySelector('#retryNotifications').onclick();assert.equal(d.querySelector('#notificationDialog').open,true);assert.match(d.querySelector('#notificationContext').textContent,/가상방문자/);assert.match(d.querySelector('#notificationDetails').textContent,/선택 담당자/);assert.match(d.querySelector('#notificationDetails').textContent,/발송 성공/);assert.match(d.querySelector('#notificationCheckTime').textContent,/조회 시각/);
  setRequestNotifyResult('one',{results:[{team:'선택 팀',recipient:'선택 담당자',channel:'sms',status:'sent',delivery_status:'delivery_failed',delivery_message:'통신사 결과 확인 필요'}]});await d.querySelector('#refreshNotification').onclick();assert.match(d.querySelector('#notificationDetails').textContent,/최종 발송 실패/);assert.equal(notifications.at(-1).request_id,'one');assert.equal(calls.filter(c=>c.path==='requests').length,1);assert.equal(d.querySelector('[data-record=two] [data-notification]'),null);await login();setRequestNotifyResult('two',{results:[{team:'다른 팀',recipient:'다른 담당자',channel:'sms',status:'sent'}]});d.querySelector('[data-details=two]').click();d.querySelector('[data-notification=two]').click();await tick();assert.equal(notifications.at(-1).request_id,'two');await d.querySelector('#login').onclick();assert.equal(d.querySelector('#notificationDialog').open,false);assert.equal(d.querySelector('#notificationDetails').textContent,'');
 }finally{dom.window.close();}
});
test('manual notification lookup opens immediately with a loading state and reports query errors',async()=>{
 const {dom,d,setNotifyHook}=await setup({own:true});try{let resolve;setNotifyHook(()=>new Promise(r=>{resolve=r;}));d.querySelector('[data-details=one]').click();d.querySelector('[data-notification=one]').click();assert.equal(d.querySelector('#notificationDialog').open,true);assert.equal(d.querySelector('#refreshNotification').disabled,true);assert.match(d.querySelector('#notificationDetails').textContent,/조회하고 있습니다/);resolve({results:[{team:'관리팀',recipient:'담당자',channel:'sms',status:'pending',message:'발송 대기'}]});await tick();assert.equal(d.querySelector('#refreshNotification').disabled,false);assert.match(d.querySelector('#notificationDetails').textContent,/발송 대기/);setNotifyHook(()=>{throw Error('서버 연결 실패');});await d.querySelector('#refreshNotification').onclick();assert.match(d.querySelector('#notificationDetails').textContent,/조회 오류: 서버 연결 실패/);}finally{dom.window.close();}
});


for(const administrator of [false,true])test(`all-period reloads every saved application and clears all filters in ${administrator?'admin':'home'} view`,async()=>{
 const {dom,d,login,change,records}=await setup({own:true});try{
  if(administrator)await login();records().splice(0,records().length,{...base,id:'nov4',name:'11월4일 승인자',visit_date:'2026-11-04',visit_end_date:'2026-11-04',status:'승인 완료'},{...base,id:'nov5',name:'11월5일 대기자',visit_date:'2026-11-05',visit_end_date:'2026-11-05',status:'승인 대기',own:true,author_name:'신청자'},{...base,id:'older',name:'지난 기간 신청',visit_date:'2026-09-01',visit_end_date:'2026-09-01',status:'승인 대기'});await d.querySelector('#refresh').onclick();change('statusFilter','승인 대기');change('dateFilter','2026-11-05');change('search','11월5일');assert.equal(d.querySelectorAll('[data-record]').length,1);d.querySelector('[data-select=nov5]').click();
  records().push({...base,id:'new-arrival',name:'새로 저장된 신청',visit_date:'2026-12-01',visit_end_date:'2026-12-01',status:'승인 완료'});
  await d.querySelector('#weekAll').onclick();assert.equal(d.querySelector('#statusFilter').value,'');assert.equal(d.querySelector('#dateFilter').value,'');assert.equal(d.querySelector('#search').value,'');assert.equal(d.querySelectorAll('[data-record]').length,4);assert.ok(d.querySelector('[data-record=nov4]'));assert.ok(d.querySelector('[data-record=older]'));assert.ok(d.querySelector('[data-record=new-arrival]'));assert.equal(d.querySelector('#selectedCount').textContent,'0명 선택 · 최대 '+(administrator?10:5)+'명');assert.equal(d.querySelector('#weekLabel').textContent,'기간 제한 없음');assert.equal(d.querySelector('[data-record=nov4]').textContent.includes(base.birth),administrator);
  change('statusFilter','승인 완료');assert.equal(d.querySelectorAll('[data-record]').length,2);
 }finally{dom.window.close();}
});


test('new pending submissions refresh at five seconds then stop automatic reads on completion',async()=>{
 const {dom,enter,submit,notifications,setNotifyResult,advanceNotificationClock,runNotificationPoll}=await setup();try{setNotifyResult({results:[{team:'관리팀',channel:'sms',status:'pending',retryable:true,message:'발송 대기'}]});enter('purpose','회의');enter('team','관리팀');enter('name','가상방문자');enter('birth','19900101');enter('phone','01000000000');await submit();assert.equal(notifications.length,1);advanceNotificationClock(4000);await runNotificationPoll();assert.equal(notifications.length,1);advanceNotificationClock(1000);await runNotificationPoll();assert.equal(notifications.length,2);setNotifyResult({results:[{team:'관리팀',channel:'sms',status:'sent'}]});advanceNotificationClock(5000);await runNotificationPoll();assert.equal(notifications.length,3);advanceNotificationClock(5000);await runNotificationPoll();assert.equal(notifications.length,3);}finally{dom.window.close();}
});


test('manual dispatch shortcut is admin-only and explicitly preserves automatic delivery',async()=>{
 const {dom,d,login}=await setup({own:true});try{assert.equal(d.querySelector('#manualNotificationActions').hidden,true);await login();assert.equal(d.querySelector('#manualNotificationActions').hidden,false);assert.match(d.querySelector('#manualNotificationActions').textContent,/자동 발송은 유지/);assert.match(d.querySelector('#manualNotificationActions').textContent,/Run workflow/);assert.match(d.querySelector('#manualNotificationActions a').href,/notify-queue.yml$/);await d.querySelector('#login').onclick();assert.equal(d.querySelector('#manualNotificationActions').hidden,true);}finally{dom.window.close();}
});

test('separate visitor details survive refresh without expanding table rows and the mobile action bar follows actual selection',async()=>{
 const {dom,d}=await setup({own:true});try{
  d.querySelector('[data-details=one]').click();
  await d.querySelector('#refresh').onclick();
  assert.equal(d.querySelector('#recordDialog').open,true);assert.ok(!d.querySelector('[data-record=one] details'));assert.equal(d.querySelectorAll('#recordDetails .record-purpose').length,1);
  assert.equal(d.body.classList.contains('has-selection'),false);
  const checkbox=d.querySelector('[data-select=one]');checkbox.checked=true;checkbox.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.equal(d.body.classList.contains('has-selection'),true);
  checkbox.checked=false;checkbox.dispatchEvent(new dom.window.Event('change',{bubbles:true}));
  assert.equal(d.body.classList.contains('has-selection'),false);
 }finally{dom.window.close();}
});

test('Seetec original XLS download is admin-only, uses current filters and produces an XLS blob',async()=>{
 const {dom,d,login,change,getBlob}=await setup({own:true});try{
  assert.equal(d.querySelector('#adminSettings').hidden,true);
  await d.querySelector('#downloadSeetecExcel').onclick();assert.equal(getBlob(),undefined);
  await login();change('search','가상방문자');
  await d.querySelector('#downloadSeetecExcel').onclick();const blob=getBlob();assert.equal(blob.type,'application/vnd.ms-excel');
  const data=new Uint8Array(await blob.arrayBuffer());assert.deepEqual([...data.slice(0,8)],[0xd0,0xcf,0x11,0xe0,0xa1,0xb1,0x1a,0xe1]);
  const file=Buffer.from(data);assert.ok(file.includes(Buffer.from('가상방문자','utf16le')));assert.ok(!file.includes(Buffer.from('예시방문자','utf16le')));assert.ok(!file.includes(Buffer.from('테스트방문자','utf16le')));
  assert.equal(d.querySelector('#downloadSeetecExcel').disabled,false);
  await d.querySelector('#login').onclick();assert.equal(d.querySelector('#adminSettings').hidden,true);
 }finally{dom.window.close();}
});

test('Seetec download exports selected people and falls back to the filtered roster when none are selected',async()=>{
 const {dom,d,login,change,getBlob}=await setup();try{
  await login();
  const names=['가상방문자','예시방문자','테스트방문자'];
  const exported=async()=>{await d.querySelector('#downloadSeetecExcel').onclick();return Buffer.from(await getBlob().arrayBuffer());};
  let file=await exported();for(const name of names)assert.ok(file.includes(Buffer.from(name,'utf16le')));
  d.querySelector('[data-select="two"]').click();
  file=await exported();for(const name of names)assert.equal(file.includes(Buffer.from(name,'utf16le')),name==='예시방문자');
  d.querySelector('[data-select="one"]').click();
  file=await exported();for(const name of names)assert.equal(file.includes(Buffer.from(name,'utf16le')),name!=='테스트방문자');
  d.querySelector('[data-select="two"]').click();d.querySelector('[data-select="one"]').click();
  change('statusFilter','승인 대기');file=await exported();
  for(const name of names)assert.equal(file.includes(Buffer.from(name,'utf16le')),name!=='테스트방문자');
 }finally{dom.window.close();}
});

test('visitor company is required, defaults from the first visitor, stays individually editable and is submitted',async()=>{
 const {dom,d,enter,submit,calls}=await setup({defaultCompany:false});try{
  enter('purpose','회의');enter('team','관리팀');enter('name','첫방문자');enter('birth','19900101');enter('phone','01000000000');
  await submit();assert.equal(d.activeElement.name,'company');assert.match(d.querySelector('#formError').textContent,/소속 회사명/);assert.equal(calls.length,0);
  enter('company','첫회사');await tick();assert.equal(JSON.parse(dom.window.sessionStorage.getItem('permit-draft'))[0].company,'첫회사');
  const fields=[...d.querySelectorAll('.person-fields [name]')].map(e=>e.name);assert.equal(fields.indexOf('company')+1,fields.indexOf('name'));
  d.querySelector('#add').click();assert.equal(d.querySelectorAll('[name=company]')[1].value,'첫회사');enter('company','다른회사',1);
  d.querySelector('#add').click();assert.equal(d.querySelectorAll('[name=company]')[2].value,'첫회사');d.querySelectorAll('.person-title button')[2].click();
  enter('purpose','점검',1);enter('team','관리팀',1);enter('name','둘째방문자',1);enter('birth','19910203',1);enter('phone','01012345678',1);d.querySelectorAll('[name=lunch]')[1].value='미신청';
  await submit();const saved=calls.find(c=>c.path==='requests');assert.deepEqual(saved.data.items.map(r=>r.company),['첫회사','다른회사']);
 }finally{dom.window.close();}
});

test('company drafts restore without overwriting per-visitor values; legacy records stay blank until edited',async()=>{
 const {company,...legacy}=base;
 const {dom,d,records,login,enter,submit,calls}=await setup({draft:[legacy],defaultCompany:false});try{
  assert.equal(d.querySelector('[name=company]').value,'');delete records()[0].company;await login();await d.querySelector('#refresh').onclick();d.querySelector('[data-details=one]').click();d.querySelector('[data-edit=one]').click();
  assert.equal(d.querySelector('[name=company]').value,'');d.querySelector('#reviewer').value='수정담당';await submit();assert.equal(d.activeElement.name,'company');
  enter('company','추가회사');await submit();assert.equal(calls.find(c=>c.path==='update').data.company,'추가회사');
 }finally{dom.window.close();}
 const restored=await setup({draft:[{...base,company:'회사A'},{...base,company:'회사B'}],defaultCompany:false});try{assert.deepEqual([...restored.d.querySelectorAll('[name=company]')].map(e=>e.value),['회사A','회사B']);}finally{restored.dom.window.close();}
});

test('administrator edits from the detail dialog, enters reviewer locally, reuses it, and clears it on logout',async()=>{
 const {dom,d,w,login,enter,submit,calls}=await setup();try{
  await login();assert.equal(d.querySelector('#reviewer').value,'');d.querySelector('[data-details=one]').click();d.querySelector('[data-edit=one]').click();
  assert.equal(d.querySelector('#recordDialog').open,true);assert.ok(d.querySelector('#recordEditorHost #requestForm'));enter('purpose','현장 방문 목적 수정');
  await submit();assert.equal(calls.filter(c=>c.path==='update').length,0);assert.equal(d.activeElement.id,'recordReviewer');assert.match(d.querySelector('#recordError').textContent,/처리자 이름/);
  d.querySelector('#recordReviewer').value='현장담당';d.querySelector('#recordReviewer').dispatchEvent(new w.Event('input',{bubbles:true}));await submit();
  assert.equal(calls.find(c=>c.path==='update').data.reviewer,'현장담당');assert.equal(w.sessionStorage.getItem('permit-reviewer-session'),'현장담당');assert.equal(d.querySelector('#recordDialog').open,false);assert.equal(d.querySelector('#authorLine').hidden,true);
  d.querySelector('[data-details=one]').click();assert.equal(d.querySelector('#recordReviewer').value,'현장담당');
  await d.querySelector('#recordActions').onclick({target:d.querySelector('[data-delete=one]')});assert.equal(calls.find(c=>c.path==='bulk').data.reviewer,'현장담당');
  await d.querySelector('#login').onclick();assert.equal(d.querySelector('#reviewer').value,'');assert.equal(w.sessionStorage.getItem('permit-reviewer-session'),null);assert.equal(d.querySelector('#recordDialog').open,false);assert.equal(d.querySelector('#recordDetails').textContent,'');
 }finally{dom.window.close();}
});

test('company column and details show originals only to the owner and administrator',async()=>{
 const {dom,d,login}=await setup({own:true});try{
  const company=id=>d.querySelector('[data-record="'+id+'"] .visitor-company').textContent;
  assert.equal(company('one'),base.company);
  const own=d.querySelector('[data-record="one"]');
  const companyCell=own.querySelector('[data-label="소속 회사"]');
  assert.equal(companyCell.previousElementSibling.dataset.label,'이름');
  assert.equal(companyCell.nextElementSibling.dataset.label,'생년월일');
  assert.ok(own.querySelector('.roster-phone-full br'));

  assert.equal(company('two'),'검증**');
  d.querySelector('[data-details=one]').click();
  assert.equal(d.querySelector('#recordDetails [data-field="소속 회사"] dd').textContent,base.company);
  assert.equal(d.querySelector('#recordReviewerBar').hidden,true);
  d.querySelector('#closeRecord').click();
  await login();
  assert.equal(company('one'),base.company);
  assert.equal(company('two'),base.company);
  d.querySelector('[data-details=two]').click();
  assert.equal(d.querySelector('#recordDetails [data-field="소속 회사"] dd').textContent,base.company);
 }finally{dom.window.close();}
});
test('public detail dialog shows full purpose without private company, original birth or management actions',async()=>{
 const {dom,d}=await setup();try{
  const row=d.querySelector('[data-record=one]');assert.equal(row.querySelectorAll('details,[data-edit],[data-delete]').length,0);d.querySelector('[data-details=one]').click();
  assert.equal(d.querySelector('#recordDialog').open,true);assert.equal(d.querySelector('#recordDetails .record-purpose dd').textContent,base.purpose);assert.equal(d.querySelector('#recordReviewerBar').hidden,true);
  assert.ok(!d.querySelector('#recordDetails').textContent.includes(base.birth));assert.ok(!d.querySelector('#recordDetails').textContent.includes(base.company));assert.equal(d.querySelector('#recordDetails [data-field="소속 회사"] dd').textContent,'검증**');assert.equal(d.querySelectorAll('#recordDialog [data-edit],#recordDialog [data-delete],#recordDialog [data-notification]').length,0);
 }finally{dom.window.close();}
});

test('notification polling pauses in hidden tabs, backs off errors, stops at ten minutes and keeps manual refresh',async()=>{
 const {dom,d,enter,submit,notifications,setNotifyResult,setNotifyHook,advanceNotificationClock,runNotificationPoll}=await setup();
 try{
  setNotifyResult({results:[{team:'관리팀',channel:'sms',status:'pending',retryable:true,message:'대기'}]});
  for(const [key,value] of Object.entries({purpose:'회의',team:'관리팀',name:'가상방문자',birth:'19900101',phone:'01000000000'}))enter(key,value);
  await submit();assert.equal(notifications.length,1);
  Object.defineProperty(d,'visibilityState',{configurable:true,value:'hidden'});advanceNotificationClock(5000);await runNotificationPoll();assert.equal(notifications.length,1);
  Object.defineProperty(d,'visibilityState',{configurable:true,value:'visible'});setNotifyHook(async()=>{throw Error('offline');});await runNotificationPoll();assert.equal(notifications.length,2);
  advanceNotificationClock(5000);await runNotificationPoll();assert.equal(notifications.length,2);
  advanceNotificationClock(5000);await runNotificationPoll();assert.equal(notifications.length,3);
  advanceNotificationClock(600000);await runNotificationPoll();assert.equal(notifications.length,3);
  setNotifyHook(null);await d.querySelector('#retryNotifications').onclick();assert.equal(notifications.length,4);
 }finally{dom.window.close();}
});

test('quota error stops automatic notification reads',async()=>{
 const {dom,enter,submit,notifications,setNotifyHook,advanceNotificationClock,runNotificationPoll}=await setup();
 try{setNotifyHook(async()=>{const error=Error('quota');error.code='resource-exhausted';throw error;});
 for(const [key,value] of Object.entries({purpose:'회의',team:'관리팀',name:'가상방문자',birth:'19900101',phone:'01000000000'}))enter(key,value);
 await submit();assert.equal(notifications.length,1);advanceNotificationClock(300000);await runNotificationPoll();assert.equal(notifications.length,1);
 }finally{dom.window.close();}
});
