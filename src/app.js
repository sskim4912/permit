import {HISTORY_FIELDS,HISTORY_RESULTS,FAILURE_REASONS,visitRange} from './request-history.js';
import {createNotificationUI} from './notification-ui.js';
import {createDirectoryUI,defaultTeams,teamLabel} from './directory-ui.js';
import {buildMailDocument,buildDraftEmail} from './mail-document.js';
import {composeMailto} from './mail-recipients.js';
import {createPermitAPI} from './firebase-api.js';
const {api} = createPermitAPI();
const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const today = new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
let directoryTeams=structuredClone(defaultTeams),pendingNotificationIds=[],pendingNotificationQueue='',notificationChecking=false,notificationSequence=0,notificationFinished=false,notificationManualEligible=false,notificationStartedAt=Date.now(),notificationLastCheckedAt=0,notificationFailures=0;
const fields = [
 ['visit_date','방문시작일','date'],['visit_end_date','방문종료일','date'],['purpose','방문목적','text','회의 참석'],['team','요청팀','text','안전팀 / 공무팀 / 관리팀'],['gate','출입위치',['서문','정문']],
 ['company','소속 회사명','text','방문자 소속 회사명'],['name','이름','text','방문자 이름'],['birth','생년월일','text',today],['phone','휴대전화','tel','010-0000-0000'],['plate','차량번호','text','123가0000'],
 ['vehicle_type','차종',['승용','승합']],['vehicle_name','차명','text','차명 입력'],['role','탑승 구분',['운전자','동승자','도보']],['shoes','안전화',['필요없음',...Array.from({length:15},(_,i)=>String(230+i*5))]],['lunch','점심신청',['','중식신청','미신청']]];
const required = new Set(['visit_date','visit_end_date','purpose','team','company','name','birth','phone','lunch']);
let detailId='';
let admin=false, rows=[], editing=null, busy=false, timer=null, refreshId=0, recipient='', mailItems=[], mailDocument=null, toastTimer;
const selected=new Map();
const canEdit=row=>admin||(row?.own&&['승인 대기','현장 제출'].includes(row.status)&&!row.delivery_at);
const selectionLimit=()=>admin?10:5;
const hasOwn=()=>rows.some(row=>row.own);
const columnCount=()=>15;
const statusLabel=row=>row.status==='승인 완료'?'승인 완료':'승인 대기';
const deliveryLabel=row=>row.delivery_at?new Date(row.delivery_at).toLocaleString('ko-KR',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}):row.status==='발주처 제출'?'기존 전달 기록':'전달 전';
function toast(message){clearTimeout(toastTimer);$('toast').textContent=message;$('toast').style.display='block';toastTimer=setTimeout(()=>{$('toast').style.display='none';},4000);}
function formatBirth(value){const d=value.replace(/\D/g,'').slice(0,8);return [d.slice(0,4),d.slice(4,6),d.slice(6,8)].filter(Boolean).join('-');}
function formatPhone(value){const d=value.replace(/\D/g,'').slice(0,11);if(d.length<=3)return d;if(d.length<=7)return d.slice(0,3)+'-'+d.slice(3);const split=d.length===11?7:6;return d.slice(0,3)+'-'+d.slice(3,split)+'-'+d.slice(split);}
function formatInput(input){const pos=input.selectionStart??input.value.length,digits=input.value.slice(0,pos).replace(/\D/g,'').length;input.value=(input.name==='birth'?formatBirth:formatPhone)(input.value);let cursor=0,count=0;while(cursor<input.value.length&&count<digits){if(/\d/.test(input.value[cursor]))count++;cursor++;}if(input.value[cursor]==='-')cursor++;input.setSelectionRange(cursor,cursor);}
function markup([key,label,type,hint],item){const value=item[key]??(key==='visit_end_date'?(item.visit_date??today):key==='visit_date'?today:'');let control;if(key==='team'){const known=directoryTeams.some(t=>t.name===value);control=`<select name="team" aria-label="요청팀" required><option value="">팀 선택</option>${value&&!known?`<option selected value="${esc(value)}">기존: ${esc(value)}</option>`:''}${directoryTeams.map(t=>`<option value="${esc(t.name)}" data-team-id="${esc(t.id)}" ${t.name===value?'selected':''}>${esc(teamLabel(t))}</option>`).join('')}</select>`;}else if(Array.isArray(type)){const legacy=value&&!type.includes(value)?`<option selected disabled value="${esc(value)}">기존값: ${esc(value)}</option>`:'';control=`<select name="${key}" aria-label="${label}" ${required.has(key)?'required':''}>${legacy}${type.map(v=>`<option value="${v}" ${v===value?'selected':''}>${key==='lunch'?(v===''?'선택해 주세요':v==='중식신청'?'점심신청':'미신청'):key==='gate'&&v==='정문'?'정문 [VIP]':v}${key==='shoes'&&v!=='필요없음'?'mm':''}</option>`).join('')}</select>`;}else control=`<input name="${key}" type="${type}" aria-label="${label}" ${required.has(key)?'required':''} maxlength="200" placeholder="${hint||''}" value="${esc(value)}">`;return `<label><span>${label}${required.has(key)?' *':''}</span>${control}${key==='lunch'?'<small class="meal-hint">점심신청 / 미신청 중 선택</small>':''}</label>`;}
function renumber(){[...$('people').children].forEach((box,index)=>box.querySelector('.person-title b').textContent='방문자 '+(index+1));}
function syncVehicleFields(box){
 const passenger=box.querySelector('[name="role"]').value==='동승자';
 for(const input of box.querySelectorAll('[name="plate"],[name="vehicle_type"],[name="vehicle_name"]')){
  input.disabled=passenger;
  if(passenger)input.value='';
  else if(input.name==='vehicle_type'&&input.selectedIndex===-1)input.selectedIndex=0;
 }
}
function addPerson(item={},save=false){if($('people').children.length>=10){toast('한 번에 10명까지 신청할 수 있습니다.');return;}const box=document.createElement('section');box.className='person';box.innerHTML='<div class="person-title"><b></b><button type="button" aria-label="방문자 삭제">×</button></div><div class="person-fields">'+fields.map(field=>markup(field,item)).join('')+'</div>';
 for(const input of box.querySelectorAll('[name="birth"],[name="phone"]')){input.value=(input.name==='birth'?formatBirth:formatPhone)(input.value);input.inputMode='numeric';input.maxLength=input.name==='birth'?10:13;input.addEventListener('input',()=>formatInput(input));input.addEventListener('keydown',event=>{const pos=input.selectionStart;if(event.key==='Backspace'&&pos===input.selectionEnd&&pos>0&&input.value[pos-1]==='-')input.setSelectionRange(Math.max(0,pos-2),pos);});}
 const start=box.querySelector('[name="visit_date"]'),end=box.querySelector('[name="visit_end_date"]');let previousStart=start.value;end.min=start.value;start.addEventListener('change',()=>{if(end.value===previousStart)end.value=start.value;end.min=start.value;previousStart=start.value;});
 const role=box.querySelector('[name="role"]');
 role.addEventListener('change',()=>syncVehicleFields(box));
 syncVehicleFields(box);
 box.querySelector('button').onclick=()=>{if(editing)return;if($('people').children.length===1){toast('방문자 한 명 이상이 필요합니다.');return;}box.remove();renumber();updateConsent();saveDraft();};$('people').append(box);renumber();if(save){for(const id of consentChecks)$(id).checked=false;updateConsent();saveDraft();}}
function collect(){return [...$('people').children].map(box=>{const item=Object.fromEntries([...box.querySelectorAll('[name]')].map(input=>[input.name,input.value.trim()]));const id=box.querySelector('[name=team]')?.selectedOptions[0]?.dataset.teamId;if(id)item.team_id=id;return item;});}
function setPeople(items){$('people').innerHTML='';(items.length?items:[{}]).forEach(item=>addPerson(item));}
function saveDraft(){clearTimeout(timer);if(editing)return;try{sessionStorage.setItem('permit-author-draft',$('authorName').value);sessionStorage.setItem('permit-application-mode',$('privacyStaffMode').checked?'proxy':'self');const items=collect(),meaningful=items.some(item=>['purpose','team','company','name','birth','phone','plate','vehicle_name'].some(key=>item[key])||item.visit_date!==today||item.visit_end_date!==item.visit_date);if(meaningful){sessionStorage.setItem('permit-draft',JSON.stringify(items));$('draftStatus').textContent='✓ 입력 내용 자동 임시저장됨 · 이 탭에서 이어서 작성';}else{sessionStorage.removeItem('permit-draft');$('draftStatus').textContent='입력하면 이 탭에 자동 임시저장됩니다.';}}catch(e){$('draftStatus').textContent='자동 임시저장 불가 · 현재 입력은 유지됩니다. 브라우저 저장소를 허용해 주세요.';}}
function restoreDraft(){try{$('authorName').value=sessionStorage.getItem('permit-author-draft')||'';const stored=JSON.parse(sessionStorage.getItem('permit-draft')||'[]');if(!Array.isArray(stored)||stored.length>10||stored.some(item=>!item||typeof item!=='object'))throw Error();$('privacyStaffMode').checked=sessionStorage.getItem('permit-application-mode')==='proxy'||stored.length>1;$('privacySelfMode').checked=!$('privacyStaffMode').checked;setPeople(stored);updateConsent();$('draftStatus').textContent=stored.length?'✓ 이 탭에 자동 임시저장된 내용을 복원했습니다.':'입력하면 이 탭에 자동 임시저장됩니다.';}catch(e){setPeople([]);$('draftStatus').textContent='이전 임시저장을 읽지 못했습니다. 새 입력은 작성할 수 있습니다.';}}
function fieldError(input,message){$('formError').textContent=message;input.setAttribute('aria-invalid','true');input.focus();input.scrollIntoView?.({block:'nearest'});return false;}
function clearReviewer(){for(const id of ['reviewer','recordReviewer'])$(id).value='';try{sessionStorage.removeItem('permit-reviewer-session');}catch(e){}}
function rememberReviewer(value){$('reviewer').value=value;$('recordReviewer').value=value;try{if(admin&&value)sessionStorage.setItem('permit-reviewer-session',value);else sessionStorage.removeItem('permit-reviewer-session');}catch(e){}}
function reviewerName(){
 const modal=$('recordDialog').open,input=modal?$('recordReviewer'):$('reviewer'),value=(input.value||$('reviewer').value).trim();
 if(!value||value.length>50){const message='수정·삭제 기록에 남길 처리자 이름을 입력해 주세요.';$('adminError').textContent=message;if(modal)$('recordError').textContent=message;input.setAttribute('aria-invalid','true');input.focus();input.scrollIntoView?.({block:'nearest'});return null;}
 rememberReviewer(value);input.removeAttribute('aria-invalid');$('recordError').textContent='';return value;
}
function actionActor(items,errorTarget=$('adminError')){
 if(!admin){if(items.some(row=>!row.own||!row.author_name)){errorTarget.textContent='신청한 브라우저의 본인 신청만 관리할 수 있습니다.';return null;}return items[0]?.author_name||null;}
 const name=reviewerName();if(!name){errorTarget.textContent=$('adminError').textContent;return null;}errorTarget.textContent='';return name;
}
const consentChecks=['privacyCollection','privacyThirdParty'];
function updateConsent(){
 $('privacyNotice').hidden=!!editing;
 $('privacyPolicyLink').hidden=!!editing;
 const multiple=!editing&&$('people').children.length>1;
 if(multiple&&!$('privacyStaffMode').checked){
  $('privacyStaffMode').checked=true;
  for(const id of consentChecks)$(id).checked=false;
 }
 $('privacySelfMode').disabled=busy||multiple;
 const proxy=$('privacyStaffMode').checked;
 $('privacyMultipleHelp').hidden=!multiple;
 $('privacyApplicant').hidden=proxy;
 $('privacyApplicantName').textContent=$('people').querySelector('[name=name]')?.value.trim()||'방문자 이름을 입력해 주세요';
 $('authorLine').hidden=!proxy;
 $('privacyInputHelp').hidden=!proxy;
 $('privacyCollectionLabel').textContent=proxy?'방문자의 수집·이용 동의를 확인했습니다':'개인정보 수집·이용에 동의합니다';
 $('privacyThirdPartyLabel').textContent=proxy?'방문자의 씨텍 제공 동의를 확인했습니다':'씨텍 제3자 제공에 동의합니다';
 $('submit').disabled=busy||(!editing&&(!$('privacyCollection').checked||!$('privacyThirdParty').checked));
}
for(const id of consentChecks)$(id).addEventListener('change',updateConsent);
for(const id of ['privacySelfMode','privacyStaffMode'])$(id).addEventListener('change',()=>{
 for(const check of consentChecks)$(check).checked=false;
 updateConsent();
});
for(const button of $('privacyNotice').querySelectorAll('.privacy-disclosure')){
 button.addEventListener('click',()=>{
  const panel=$(button.getAttribute('aria-controls'));
  panel.hidden=!panel.hidden;
  button.setAttribute('aria-expanded',String(!panel.hidden));
  button.textContent=panel.hidden?'내용 보기':'내용 닫기';
 });
}

function validate(){ $('formError').textContent='';if(!editing&&$('submit').disabled){$('formError').textContent='개인정보 동의와 대리 신청 확인을 완료해 주세요.';return false;}if(!editing&&$('privacyStaffMode').checked&&(!$('authorName').value.trim()||$('authorName').value.trim().length>50))return fieldError($('authorName'),'대리 신청자 이름을 50자 이내로 입력해 주세요.');$('requestForm').querySelectorAll('[aria-invalid]').forEach(input=>input.removeAttribute('aria-invalid'));
 for(const [index,box] of [...$('people').children].entries()){const prefix=`방문자 ${index+1}: `;for(const [key,label] of fields){const input=box.querySelector(`[name="${key}"]`);if(required.has(key)&&!input.value.trim())return fieldError(input,prefix+label+'을(를) 입력해 주세요.');}
 if(!editing&&!$('privacyStaffMode').checked&&box.querySelector('[name=name]').value.trim().length>50)return fieldError(box.querySelector('[name=name]'),'신청자 이름을 50자 이내로 입력해 주세요.');
 const birth=box.querySelector('[name="birth"]'),phone=box.querySelector('[name="phone"]');birth.value=formatBirth(birth.value);phone.value=formatPhone(phone.value);
 for(const [input,label] of [[box.querySelector('[name="visit_date"]'),'방문시작일'],[box.querySelector('[name="visit_end_date"]'),'방문종료일'],[birth,'생년월일']]){const value=input.value,date=new Date(value);if(!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(date.getTime())||date.toISOString().slice(0,10)!==value)return fieldError(input,prefix+label+'을(를) 실제 날짜로 입력해 주세요.');}
 const start=box.querySelector('[name="visit_date"]'),end=box.querySelector('[name="visit_end_date"]');if(end.value<start.value)return fieldError(end,prefix+'방문종료일은 방문시작일과 같거나 이후여야 합니다.');
 if(birth.value>today)return fieldError(birth,prefix+'생년월일은 오늘 이후일 수 없습니다.');if(!/^01[016789]-\d{3,4}-\d{4}$/.test(phone.value))return fieldError(phone,prefix+'휴대전화번호를 확인해 주세요. 예: 010-0000-0000');}
 if(!editing){for(const box of $('people').children){const input=box.querySelector('[name=team]');if(!input.selectedOptions[0]?.dataset.teamId)return fieldError(input,'요청팀을 목록에서 선택해 주세요.');}}
 if(editing&&!actionActor([editing],$('formError')))return false;return true;}
const endDate=row=>row.visit_end_date??row.visit_date;
const visitPeriod=row=>row.visit_date===endDate(row)?row.visit_date:row.visit_date+' ~ '+endDate(row);
function rosterVisitPeriod(row){
 const start=row.visit_date,end=endDate(row);
 const shortDate=date=>date.slice(5).replace('-','/');
 const sameYear=start.slice(0,4)===end.slice(0,4);
 const format=date=>sameYear?shortDate(date):date.slice(2).replaceAll('-','/');
 const desktop=start===end?format(start):format(start)+'~'+format(end);
 const mobile=start===end?shortDate(start):shortDate(start)+'~'+(start.slice(0,7)===end.slice(0,7)?end.slice(8):shortDate(end));
 return `<span class="roster-date-full"${sameYear?'':' data-cross-year'} title="${esc(visitPeriod(row))}">${esc(desktop)}</span><span class="roster-date-compact" title="${esc(visitPeriod(row))}">${esc(mobile)}</span>`;
}
const lunchLabel=row=>row.lunch==='중식신청'?'신청':row.lunch||'미선택';
const approvalTimeFull=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
const approvalTimeShort=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
function approvalDate(record){
 const date=new Date(record.at?.toDate?.()||record.at);
 return Number.isNaN(date.getTime())?null:date;
}
function shortApprovalTime(date){
 const parts=Object.fromEntries(approvalTimeShort.formatToParts(date).map(({type,value})=>[type,value]));
 return parts.month+'/'+parts.day+' '+parts.hour+':'+parts.minute;
}
function recordApprovalSummary(row){
 return `<dl class="record-approval-summary">${approvalStages.map(([key,label])=>{
  const record=row[key],date=record&&approvalDate(record);
  const status=record?`<strong>${esc(record.by||'완료')}</strong>${date?`<time datetime="${date.toISOString()}" title="${esc(approvalTimeFull.format(date))}">${esc(shortApprovalTime(date))}</time>`:''}`:approvalDone(row,key)?'기존 승인 기록':'미처리';
  return `<div><dt>${label}</dt><dd>${status}</dd></div>`;
 }).join('')}</dl>`;
}
function finalApprovalDetail(row){
 const record=row.final_approved,date=record&&approvalDate(record);
 return record?[record.by,date&&approvalTimeFull.format(date)].filter(Boolean).join(' · '):row.status==='승인 완료'?'기존 승인 기록':'미처리';
}
let weekOffset=0,allWeeks=false;
function weekRange(){const d=new Date(today+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7)+weekOffset*7);const start=d.toISOString().slice(0,10);d.setUTCDate(d.getUTCDate()+6);return [start,d.toISOString().slice(0,10)];}
function renderWeek(){
 const [start,end]=weekRange();$('weekLabel').textContent=allWeeks?'기간 제한 없음':start+' ~ '+end;
 const active=allWeeks?'weekAll':weekOffset===0?'weekCurrent':weekOffset<0?'weekPrev':'weekNext';
 for(const id of ['weekPrev','weekCurrent','weekNext','weekAll']){$(id).classList.toggle('is-active',id===active);$(id).setAttribute('aria-pressed',String(id===active));}
}
function setWeekFor(value){const monday=value=>{const d=new Date(value+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+6)%7));return d.getTime();};weekOffset=Math.round((monday(value)-monday(today))/604800000);allWeeks=false;}
function matchesFilters(row){const [start,end]=weekRange();return (allWeeks||(row.visit_date<=end&&endDate(row)>=start))&&(!$('statusFilter').value||statusLabel(row)===$('statusFilter').value)&&(!$('dateFilter').value||(row.visit_date<=$('dateFilter').value&&endDate(row)>=$('dateFilter').value))&&[row.name||'',row.team,row.purpose,row.author_name||'',row.plate||''].some(value=>value.toLowerCase().includes($('search').value.toLowerCase()));}
let sortField='visit_date',sortDirection='desc';
const approvalSortLabels={gaisu_requested:'신청',gaisu_approved:'승인',final_approved:'최종승인'};
const approvalDone=(row,key)=>!!row[key]||(key==='final_approved'&&row.status==='승인 완료');
const nameCollator=new Intl.Collator('ko',{numeric:true,sensitivity:'base'});
function sortRows(data){return data.sort((a,b)=>{
 const primary=sortField in approvalSortLabels?(Number(approvalDone(a,sortField))-Number(approvalDone(b,sortField))||String(a[sortField]?.at||'').localeCompare(String(b[sortField]?.at||''))):sortField!=='visit_date'?nameCollator.compare(a[sortField]||'',b[sortField]||''):(a.visit_date||'').localeCompare(b.visit_date||'');
 return primary*(sortDirection==='asc'?1:-1)||(b.created||'').localeCompare(a.created||'')||String(a.id).localeCompare(String(b.id));
});}
function visibleRows(){return sortRows(rows.filter(matchesFilters));}
function renderSort(){
 for(const button of document.querySelectorAll('[data-sort]')){
  const field=button.dataset.sort,active=field===sortField,label=approvalSortLabels[field]?(button.closest('.mobile-sort')&&field!=='final_approved'?'가이수 ':'')+approvalSortLabels[field]:{name:'이름',gate:'출입위치',lunch:'점심신청',visit_date:'출입날짜'}[field];
  button.textContent=label+' '+(active?(sortDirection==='asc'?'▲':'▼'):'↕');button.classList.toggle('is-active',active);
  button.setAttribute('aria-label',(field in approvalSortLabels&&field!=='final_approved'?'가이수 '+approvalSortLabels[field]:label)+' '+(active&&sortDirection==='asc'?'내림차순':'오름차순')+'으로 정렬');
 }
 for(const heading of document.querySelectorAll('[data-sort-heading]'))heading.setAttribute('aria-sort',heading.dataset.sortHeading===sortField?(sortDirection==='asc'?'ascending':'descending'):'none');
}
function updateSelection(){
 document.querySelectorAll('#list [data-select]').forEach(input=>input.disabled=busy);const count=selected.size;document.body.classList.toggle('has-selection',count>0);$('selectedCount').textContent=count+'명 선택 · 최대 '+selectionLimit()+'명';
 for(const id of ['mail','approve','delete'])$(id).disabled=busy||!count||(id!=='delete'&&!admin);
 const eligible=visibleRows().filter(canEdit),visibleSelected=eligible.filter(row=>selected.has(row.id));
 $('selectAll').hidden=!(admin||hasOwn());$('selectAll').disabled=busy||!eligible.length;$('selectAll').checked=eligible.length>0&&visibleSelected.length===eligible.length;$('selectAll').indeterminate=visibleSelected.length>0&&!$('selectAll').checked;
 $('selectAll').setAttribute('aria-label','현재 명단 선택 또는 해제 (최대 '+selectionLimit()+'명)');
}

function attachEditor(){if(editing)$('recordEditorHost').append($('requestPanel'));}
const historyDates=dates=>!dates?.length?'':dates[0]===dates[1]?dates[0]:dates.join(' ~ ');
const historyClock=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
let historySequence=0;
function clearHistory(){
 historySequence++;
 clearTimeout(historyInputTimer);
 $('requestHistoryPanel').open=false;
 $('historySearch').reset();
 for(const id of ['historyMessage','historyEvents'])$(id).textContent='';
 $('historyDetail').hidden=true;
}
function receipt(title,records){
 if(!records.length)return;
 $('saveReceiptTitle').textContent=title;
 $('saveReceiptItems').innerHTML=records.map(row=>`<li>신청번호 <strong>${esc(row.id)}</strong> · 방문일 ${esc(historyDates(visitRange(row)))}</li>`).join('');
 $('saveReceipt').hidden=false;
 $('saveReceipt').scrollIntoView?.({block:'nearest'});
}
function historyDescription(event){
 if(['failed','approval_failed'].includes(event.kind))return FAILURE_REASONS[event.reason]||'처리 실패';
 if(event.legacy)return '기존 기록 · 변경 항목 미기록';
 const dates=historyDates(event.dates);
 const previous=historyDates(event.previous);
 const changed=(event.changed||[]).filter(key=>!previous||!['visit_date','visit_end_date'].includes(key)).map(key=>HISTORY_FIELDS[key]).filter(Boolean);
 return [previous?'방문일 '+previous+' → '+dates:dates?'방문일 '+dates:'',changed.length?'변경 항목: '+changed.join(', '):''].filter(Boolean).join(' · ')||'—';
}
const historySteps=[
 ['created'],['updated','failed'],['gaisu_requested'],['gaisu_approved'],
 ['final_approved','approval_failed','delivered','deleted']
];
function historyEntry(event){
 const failed=['failed','approval_failed'].includes(event.kind);
 const actor=[event.role,event.actor].filter(Boolean).join(' · ');
 const when=event.at?historyClock.format(new Date(event.at)):'';
 const description=event.legacy?'기존 기록':historyDescription(event);
 return `<div class="history-entry"><strong class="${failed?'history-failed':'history-saved'}">${esc(HISTORY_RESULTS[event.kind]||event.kind)}</strong>${actor||when?`<span>${esc([actor,when].filter(Boolean).join(' · '))}</span>`:''}${description!=='—'?`<span>${esc(description)}</span>`:''}</div>`;
}
function historyRow(row,events=null,unavailable=false){
 const heading=`<th scope="row"><strong>${esc(row.name||'이름 기록 없음')}</strong><span>${esc(historyDates(row.dates)||'방문일 기록 없음')}</span></th>`;
 const cells=historySteps.map((kinds,index)=>{
  const entries=(events||[]).filter(event=>kinds.includes(event.kind)).map(historyEntry);
  if(index===0&&row.applicant&&!(events||[]).some(event=>event.kind==='created'&&event.actor))entries.push(`<span>신청자 ${esc(row.applicant)}</span>`);
  if(index===4){
   if(row.approver&&!(events||[]).some(event=>event.kind==='final_approved'&&event.actor))entries.push(`<span>최종 승인자 ${esc(row.approver)}</span>`);
   if(row.status)entries.push(`<strong class="history-status">${esc(row.status)}</strong>`);
  }
  return `<td>${entries.join('')||'<span class="muted">—</span>'}</td>`;
 });
 if(events===null)cells[1]=`<td class="${unavailable?'history-failed':'muted'}">${unavailable?'이력 조회 실패':'이력 불러오는 중'}</td>`;
 return heading+cells.join('');
}
let historyInputTimer;
async function searchHistory(reuse=false){
 if(!admin)return;
 clearTimeout(historyInputTimer);
 const term=$('historyTerm').value.trim(),actor=$('historyActor').value.trim();
 $('historyEvents').textContent='';$('historyDetail').hidden=true;
 const sequence=++historySequence;
 if(!term&&!actor){$('historyMessage').textContent='방문자, 신청자 또는 처리자 이름을 입력해 주세요.';return;}
 $('historyMessage').textContent='방문 이력을 찾는 중입니다.';
 try{
  const matches=await api('history-search',{term,actor,reuse});
  if(!admin||sequence!==historySequence)return;
  if(!matches.length){$('historyMessage').textContent='조건에 맞는 방문 이력이 없습니다.';return;}
  $('historyEvents').innerHTML=matches.map(row=>`<tr>${historyRow(row)}</tr>`).join('');
  const tableRows=[...$('historyEvents').rows];
  $('historyDetail').hidden=false;
  $('historyMessage').textContent='최신 방문일 순으로 처리 이력을 불러오는 중입니다.';
  let failed=0;
  for(let start=0;start<matches.length;start+=5){
   if(!admin||sequence!==historySequence)return;
   await Promise.all(matches.slice(start,start+5).map(async(row,index)=>{
    const tableRow=tableRows[start+index];
    try{
     const result=await api('history',{id:row.id});
     if(admin&&sequence===historySequence)tableRow.innerHTML=historyRow({...row,...result},result.events);
    }catch(error){
     if(admin&&sequence===historySequence){failed++;tableRow.innerHTML=historyRow(row,null,true);}
    }
   }));
  }
  if(admin&&sequence===historySequence)$('historyMessage').textContent=failed
   ? `일부 이력(${failed}건)을 불러오지 못했습니다. 조회를 다시 눌러 주세요.`
   : `최신 방문일 순 · ${matches.length}건 표시${matches.length===50?' (최대 50건)':''}`;
 }catch(error){if(admin&&sequence===historySequence)$('historyMessage').textContent=error.message;}
}
$('historySearch').onsubmit=event=>{event.preventDefault();void searchHistory();};
for(const id of ['historyTerm','historyActor'])$(id).addEventListener('input',event=>{
 clearTimeout(historyInputTimer);
 historySequence++;
 if(!event.isComposing)historyInputTimer=setTimeout(()=>searchHistory(true),450);
});
function closeRecord(){if(editing)closeEditor();detailId='';$('recordDialog').close();$('recordDetails').innerHTML='';$('recordActions').innerHTML='';$('recordError').textContent='';}
const visibleCompany=(row,personal)=>personal?(row.company||'미입력(기존 신청)'):(row.company_mask||'***');
function renderRecord(){
 if(!detailId||editing)return;const row=rows.find(r=>r.id===detailId);if(!row){closeRecord();return;}
 const personal=admin||row.own,field=(label,value)=>`<div data-field="${esc(label)}"><dt>${esc(label)}</dt><dd>${esc(value||'—')}</dd></div>`;
 $('recordTitle').textContent=(row.name||'신청')+' · 상세·수정';$('recordReviewerBar').hidden=!admin;$('recordReviewer').value=$('reviewer').value;
 const historyOpen=$('recordDetails').querySelector('.record-history')?.open;
 $('recordDetails').innerHTML=`<dl class="record-grid record-overview">${field('출입 기간',visitPeriod(row))}${personal?field('신청번호',row.id):''}${field('소속 회사',visibleCompany(row,personal))}${field('요청팀',row.team)}${field('생년월일',personal?row.birth:row.birth_mask||'****-**-**')}${field('휴대전화',row.phone)}${field('차량번호',row.plate)}${field('차명',row.vehicle_name)}${field('탑승 구분',row.role)}${field('출입위치',row.gate)}${field('점심신청',lunchLabel(row))}${field('최종 승인',finalApprovalDetail(row))}${field('안전화',row.shoes)}<div class="record-purpose">${'<dt>방문목적</dt><dd>'+esc(row.purpose||'—')+'</dd>'}</div></dl>${recordApprovalSummary(row)}${personal?`<details class="record-history"><summary>처리 이력</summary><dl class="record-grid">${field('최초 신청자',row.author_name||'기존 신청')}${field('최근 수정자',row.modified_by)}${field('최근 수정 시각',row.modified_at?new Date(row.modified_at).toLocaleString('ko-KR'):'')}${field('발주처 전달',deliveryLabel(row))}</dl></details>`:''}`;
 if(historyOpen&&$('recordDetails').querySelector('.record-history'))$('recordDetails').querySelector('.record-history').open=true;
 $('recordActions').innerHTML=(canEdit(row)?`<button type="button" class="primary" data-edit="${esc(row.id)}">수정하기</button><button type="button" class="danger" data-delete="${esc(row.id)}">삭제하기</button>`:row.own?'<small>전달·승인 후에는 관리자에게 문의해 주세요.</small>':'')+(personal?`<button type="button" class="outline" data-notification="${esc(row.id)}">알림 발송 결과 확인</button>`:'');
}
function openRecord(row){if(busy)return;if(editing)closeEditor();detailId=row.id;renderRecord();$('recordError').textContent='';if(!$('recordDialog').open)$('recordDialog').showModal();}
const approvalStages=[['gaisu_requested','가이수 신청'],['gaisu_approved','가이수 승인'],['final_approved','최종 승인']];
function approvalCell(row,key,label){
 const record=row[key],done=approvalDone(row,key);
 const allowed=admin||(row.own&&key!=='final_approved'&&row.status!=='승인 완료'&&!row.final_approved);
 const date=record&&approvalDate(record);
 const fullTime=date?approvalTimeFull.format(date):'';
 const displayTime=date&&key==='final_approved'?shortApprovalTime(date):fullTime;
 const completedMark=key==='final_approved'&&done?'<span class="approval-complete-mark" role="img" aria-label="완료">✓ </span>':'';
 const stamp=record?`<strong>${completedMark}${esc(record.by)}</strong>${date?`<time datetime="${date.toISOString()}" title="${esc(fullTime)}">${esc(displayTime)}</time>`:''}`:done?`<small>${completedMark}기존 승인 기록</small>`:'<small>미처리</small>';
 return `<td data-label="${label}" class="approval-cell ${key==='final_approved'?'final-approval-cell':''}"><label class="approval-record"><input type="checkbox" data-approval="${key}" data-id="${esc(row.id)}" aria-label="${esc(row.name||'신청')} ${label}" ${done?'checked':''} ${!allowed||done||busy?'disabled':''}><span>${stamp}</span></label></td>`;
}
async function processApproval(checkbox){
 const row=rows.find(r=>r.id===checkbox.dataset.id),stage=checkbox.dataset.approval,label=approvalStages.find(([key])=>key===stage)?.[1];checkbox.checked=false;
 if(!row||busy||row[stage]||(!admin&&(!row.own||stage==='final_approved')))return;
 const actor=admin?reviewerName():row.author_name;if(!actor){toast($('adminError').textContent||'최초 신청자 정보가 없는 신청은 관리자에게 요청해 주세요.');return;}
 if(!confirm(`${row.name||'선택한 신청'}의 ${label}을 처리할까요? 처리자 이름과 현재 시각을 기록하며 체크한 기록은 유지됩니다.`))return;
 busy=true;render();
 try{await api('approval',{id:row.id,version:row.version,stage,...(admin?{reviewer:actor}:{})});selected.delete(row.id);if(editing?.id===row.id)closeEditor();toast(label+' 처리 완료');await refresh();}
 catch(e){$('adminError').textContent=e.message;toast(e.message);}finally{busy=false;render();}
}
const entryCollapsed={visitor:false,administrator:true};
const entryMode=()=>admin?'administrator':'visitor';
function renderEntryVisibility(){
 const collapsed=!editing&&entryCollapsed[entryMode()];
 $('entryContent').hidden=collapsed;
 $('entryToggle').hidden=!!editing;
 $('entryToggle').textContent=collapsed?'펼치기':'접기';
 $('entryToggle').setAttribute('aria-expanded',String(!collapsed));
}
$('entryToggle').onclick=()=>{
 if(editing)return;
 const mode=entryMode();
 entryCollapsed[mode]=!entryCollapsed[mode];
 renderEntryVisibility();
};
function visibleRosterAnchor(){
 if(editing||document.querySelector('dialog[open]'))return null;
 const header=document.querySelector('.roster-table thead').getBoundingClientRect();
 const boundary=Math.max(0,header.bottom);
 for(const row of $('list').querySelectorAll('[data-record]')){
  const rect=row.getBoundingClientRect();
  if(rect.bottom>boundary&&rect.top<window.innerHeight)return {id:row.dataset.record,top:rect.top};
 }
 return null;
}
function restoreRosterAnchor(anchor){
 if(!anchor)return;
 const row=[...$('list').querySelectorAll('[data-record]')].find(item=>item.dataset.record===anchor.id);
 if(!row)return;
 const delta=row.getBoundingClientRect().top-anchor.top;
 if(Math.abs(delta)>=1)window.scrollBy({top:delta,behavior:'instant'});
}
function render(){renderEntryVisibility();updateConsent();directoryUI.setAdmin(admin);$('notificationManual').hidden=!(admin&&notificationManualEligible);const focused=$('requestPanel').contains(document.activeElement)?document.activeElement:null;if($('requestPanel').closest('#list'))$('formHome').append($('requestPanel'));
 renderWeek();renderSort();const managed=admin||hasOwn();document.body.classList.toggle('admin-mode',managed);$('adminControls').hidden=!managed;$('mail').hidden=!admin;$('approve').hidden=!admin;$('ownerHelp').hidden=managed;$('processorLabel').textContent='관리자 담당자 이름';$('modeHint').textContent=admin?'관리자 담당자 이름으로 수정·삭제·발주처 제출을 처리합니다.':'같은 브라우저의 본인 신청은 이름을 다시 입력하지 않고 수정·삭제할 수 있습니다. (최대 5명 선택)';$('adminSettings').hidden=!admin;$('notificationPolicyPanel').hidden=!admin;syncBalanceAccess();if(!admin)$('notificationPolicyPanel').open=false;$('requestHistoryPanel').hidden=!admin;if(!admin&&$('requestHistoryPanel').open)clearHistory();$('applicantDownload').hidden=true;$('adminActor').hidden=!admin;document.querySelectorAll('.admin-only').forEach(element=>element.hidden=!admin);$('loginLabel').textContent=admin?'관리자 모드 · 로그아웃':'관리자 접속';
 const list=visibleRows();if(editing&&!list.some(row=>row.id===editing.id))list.unshift(editing);$('count').textContent=list.length+'명';
 const cell=(label,value,cls='')=>`<td data-label="${label}" class="${cls}">${value}</td>`;
 $('list').innerHTML=list.length?list.map((row,index)=>{
 const personal=admin||row.own, value=key=>key==='birth'&&!personal?esc(row.birth_mask||'****-**-**'):esc(row[key]||'—');
 const phone=row.phone||'—';
 const phoneParts=/^(01[016789])-?(\d{3,4})-?(\d{4}|\*{4})$/.exec(phone);
 const phoneLabel=phoneParts?'전화('+phoneParts[1]+')':'전화';
 const phoneCompact=phoneParts?phoneParts[2]+'-'+phoneParts[3]:phone;
 const purpose=row.purpose||'—';
 const purposeCharacters=Array.from(purpose);
 const purposePreview=purposeCharacters.length>8?purposeCharacters.slice(0,8).join('')+'…':purpose;
 return `<tr data-record="${esc(row.id)}" class="${selected.has(row.id)?'selected':''}">${cell('순번',`<span class="number-choice"><span>${index+1}</span>${canEdit(row)?`<input type="checkbox" data-select="${esc(row.id)}" aria-label="${esc(row.name||'신청')} 선택" ${selected.has(row.id)?'checked':''}>`:''}</span>`,'number-cell')}${cell('출입날짜',rosterVisitPeriod(row))}${cell('이름',`<button type="button" class="record-info record-link" data-details="${esc(row.id)}"><span class="visitor-identity"><span class="visitor-name">${value('name')}</span><span class="visitor-company visitor-company-mobile" title="${esc(visibleCompany(row,personal))}">${esc(personal&&!row.company?'—':visibleCompany(row,personal))}</span></span><span class="record-action-label">상세·수정</span></button>`)}${cell('소속 회사',`<span class="visitor-company">${esc(personal&&!row.company?'—':visibleCompany(row,personal))}</span>`)}${cell('생년월일',value('birth'))}${cell('휴대전화번호',`<span class="roster-phone-full" aria-label="${esc(phone)}">${phoneParts?`${esc(phoneParts[1])}<br>${esc(phoneCompact)}`:esc(phone)}</span><span class="roster-phone-compact"><span class="roster-phone-label">${esc(phoneLabel)}</span><span>${esc(phoneCompact)}</span></span>`)}${cell('차량번호',value('plate'))}${cell('차명',value('vehicle_name'))}${cell('운전자 해당여부',value('role'))}${cell('방문목적',`<span class="purpose-preview" title="${esc(purpose)}">${esc(purposePreview)}</span>`)}${cell('출입위치',esc(row.gate||'—'))}${approvalStages.map(([key,label])=>approvalCell(row,key,label)).join('')}${cell('점심신청',esc(lunchLabel(row)))}${cell('안전화',value('shoes'))}</tr>`;
 }).join(''):`<tr><td class="empty" colspan="16">해당 조건의 신청이 없습니다.</td></tr>`;
 attachEditor();renderRecord();if(editing&&focused)focused.focus({preventScroll:true});updateSelection();}
async function refresh(force=false){const sequence=++refreshId;try{const session=await api('session');if(sequence!==refreshId)return;const wasAdmin=admin;admin=session.reviewer;if(wasAdmin&&!admin){clearHistory();clearReviewer();closeRecord();notificationUI.close();selected.clear();if(editing)closeEditor();clearMail();}if(admin&&!wasAdmin){try{const name=sessionStorage.getItem('permit-reviewer-session')||'';if(name.length<=50)rememberReviewer(name);}catch(e){}}if(!admin)clearReviewer();const data=await api('requests',undefined,{force,reuse:true});if(sequence!==refreshId)return;const anchor=wasAdmin===admin?visibleRosterAnchor():null;rows=data;render();restoreRosterAnchor(anchor);$('updated').textContent='목록 확인 '+new Date().toLocaleTimeString('ko-KR');$('loadError').textContent='';}catch(e){if(sequence!==refreshId)return;rows=[];render();$('loadError').textContent='목록을 불러오지 못했습니다. '+e.message;}}
function openEditor(item){
 if(!canEdit(item))return;if(!admin&&!actionActor([item])){toast($('adminError').textContent);return;}
 if(!editing){saveDraft();$('formHome').style.minHeight=$('formHome').getBoundingClientRect().height+'px';}detailId=item.id;editing={...item};setPeople([item]);$('recordDetails').hidden=true;$('recordActions').hidden=true;$('recordReviewerBar').hidden=!admin;$('recordReviewer').value=$('reviewer').value;
 $('formTitle').textContent='선택한 신청 수정';$('submit').textContent='수정 저장';$('cancelEdit').hidden=false;$('formError').textContent='';$('recordTitle').textContent=(item.name||'신청')+' · 수정';render();if(!$('recordDialog').open)$('recordDialog').showModal();void notifySubmitted({requestId:item.id});if(admin&&!$('reviewer').value.trim())$('recordReviewer').focus();
}
function closeEditor(){
 $('formHome').append($('requestPanel'));$('formHome').style.minHeight='';$('requestPanel').classList.remove('inline-editor');editing=null;detailId='';$('recordDialog').close();$('recordDetails').hidden=false;$('recordActions').hidden=false;$('recordDetails').innerHTML='';$('recordActions').innerHTML='';$('recordError').textContent='';
 notificationSequence++;notificationChecking=false;if(pendingNotificationQueue)void notifySubmitted();else{$('notificationResult').hidden=true;$('retryNotifications').hidden=true;$('notificationManual').hidden=true;}
 $('formTitle').textContent='방문자 입력';$('submit').textContent='신청하기 →';$('cancelEdit').hidden=true;$('formError').textContent='';restoreDraft();renderEntryVisibility();
}
function chosen(){return [...selected.values()].map(row=>({...row}));}
function clearMail(){$('mailDialog').close();$('mailBody').value='';$('mailPreview').innerHTML='';$('plainMail').open=false;mailDocument=null;$('mailRecipient').textContent='';mailItems=[];}
async function processBulk(action,items=chosen(),errorTarget=$('adminError')){if(busy)return;errorTarget.textContent='';if(!admin&&(action!=='delete'||items.some(row=>!canEdit(row)))){errorTarget.textContent='본인의 수정 가능한 신청만 선택해 주세요.';return;}const reviewer=actionActor(items,errorTarget);if(!reviewer)return;busy=true;updateSelection();$('recordMail').disabled=true;try{await api(admin?'bulk':'owner-delete',{action,items:items.map(({id,version})=>({id,version})),...(admin?{reviewer}:{})});selected.clear();if(items.some(row=>row.id===detailId))closeRecord();if(action==='delivered')clearMail();toast(action==='delete'?items.length+'명 삭제 완료':action==='approve'?items.length+'명 승인 완료 처리':items.length+'명 발주처 전달 기록 완료');await refresh();}catch(e){errorTarget.textContent=e.message;}finally{busy=false;updateSelection();$('recordMail').disabled=false;}}
$('requestForm').addEventListener('input',event=>{if(event.target.name==='name')updateConsent();event.target.removeAttribute('aria-invalid');$('formError').textContent='';if(!editing){clearTimeout(timer);timer=setTimeout(saveDraft,350);}});
$('requestForm').addEventListener('change',()=>{if(!editing){clearTimeout(timer);timer=setTimeout(saveDraft,350);}});
window.addEventListener('pagehide',()=>{if(!editing)saveDraft();});
$('add').onclick=()=>addPerson({company:$('people').querySelector('[name=company]')?.value.trim()||''},true);$('cancelEdit').onclick=()=>{closeEditor();render();};
$('requestForm').onsubmit=async event=>{event.preventDefault();if(busy||!validate())return;$('saveReceipt').hidden=true;if(navigator.onLine===false){$('formError').textContent='저장되지 않았습니다. 인터넷 연결을 확인해 주세요.';return;}clearTimeout(timer);if(!editing)saveDraft();busy=true;$('requestForm').querySelectorAll('input,select,button').forEach(input=>input.disabled=true);updateSelection();try{if(editing){const item=editing,changes=collect()[0];await api(admin?'update':'owner-update',{...changes,id:item.id,version:item.version,status:item.status,reviewer:actionActor([item])});selected.delete(item.id);closeEditor();receipt('수정 완료',[{...changes,id:item.id}]);toast('수정 내용을 저장했습니다.');}else{const items=collect();setWeekFor(items[0].visit_date);const submitted=await api('requests',{items,author_name:$('privacyStaffMode').checked?$('authorName').value.trim():items[0].name,privacy_consent:{version:1,collection:true,seetec:true,proxy:$('privacyStaffMode').checked}});for(const id of consentChecks)$(id).checked=false;$('privacySelfMode').checked=true;$('authorName').value='';pendingNotificationIds=submitted.ids||[];pendingNotificationQueue=submitted.queue_id||'';notificationFinished=false;notificationFailures=0;notificationStartedAt=Date.now();notificationLastCheckedAt=0;try{sessionStorage.setItem('permit-pending-notifications',JSON.stringify({ids:pendingNotificationIds,queue_id:pendingNotificationQueue}));}catch(e){}try{for(const key of ['permit-draft','permit-author-draft','permit-application-mode'])sessionStorage.removeItem(key);}catch(e){}setPeople([]);$('draftStatus').textContent='신청 완료 · 새 방문자를 입력할 수 있습니다.';selected.clear();$('statusFilter').value='승인 대기';$('dateFilter').value='';$('search').value='';receipt('접수 완료',items.flatMap((item,index)=>submitted.ids?.[index]?[{...item,id:submitted.ids[index]}]:[]));toast(items.length+'명 신청이 접수되었습니다.');const notifying=notifySubmitted();await notifying;}await refresh();}catch(e){
 const unknown=['unavailable','deadline-exceeded','unknown','internal'].includes(e.code)||navigator.onLine===false;
 $('formError').textContent=(unknown?'저장 여부를 확인할 수 없습니다. 목록을 새로고침해 확인해 주세요. ':'저장되지 않았습니다. ')+e.message+(editing?' · 신청번호 '+editing.id:'');
 }finally{busy=false;$('requestForm').querySelectorAll('input,select,button').forEach(input=>input.disabled=false);[...$('people').children].forEach(syncVehicleFields);updateConsent();updateSelection();}};
$('list').addEventListener('change',async event=>{const approval=event.target.closest('[data-approval]');if(approval){await processApproval(approval);return;}const checkbox=event.target.closest('[data-select]');if(!checkbox)return;const row=rows.find(item=>item.id===checkbox.dataset.select);if(!row||!canEdit(row))return;if(checkbox.checked){if(selected.size>=selectionLimit()){checkbox.checked=false;toast('한 번에 '+selectionLimit()+'명까지 선택할 수 있습니다.');return;}selected.set(row.id,{...row});}else selected.delete(row.id);checkbox.closest('tr').classList.toggle('selected',checkbox.checked);updateSelection();});
async function recordAction(event){const detail=event.target.closest('[data-details]');if(detail){const row=rows.find(r=>r.id===detail.dataset.details);if(row)openRecord(row);return;}const notification=event.target.closest('[data-notification]');if(notification){const row=rows.find(r=>r.id===notification.dataset.notification);if(row&&(admin||row.own))return notificationUI.open({request_id:row.id,label:(row.name||'신청')+' · '+visitPeriod(row)});return;}const remove=event.target.closest('[data-delete]');if(remove){const row=rows.find(row=>row.id===remove.dataset.delete);if(row&&canEdit(row))return requestDelete([row]);return;}const button=event.target.closest('[data-edit]');if(button){const item=rows.find(row=>row.id===button.dataset.edit);if(item)openEditor(item);}}
$('list').onclick=recordAction;$('recordActions').onclick=recordAction;
$('closeRecord').onclick=()=>{if(!busy)closeRecord();};
$('recordDialog').addEventListener('cancel',event=>{event.preventDefault();if(!busy)closeRecord();});
$('recordDialog').addEventListener('close',()=>{if(!$('recordDialog').open&&(detailId||editing))closeRecord();});
$('recordReviewer').addEventListener('input',()=>{rememberReviewer($('recordReviewer').value);$('recordReviewer').removeAttribute('aria-invalid');$('recordError').textContent='';$('adminError').textContent='';});
$('selectAll').onchange=()=>{if(busy)return;const clear=selected.size>0;selected.clear();if(!clear)visibleRows().filter(canEdit).slice(0,selectionLimit()).forEach(row=>selected.set(row.id,{...row}));render();};
document.querySelectorAll('[data-sort]').forEach(button=>button.onclick=()=>{
 const field=button.dataset.sort;if(sortField===field)sortDirection=sortDirection==='asc'?'desc':'asc';else{sortField=field;sortDirection=field==='visit_date'?'desc':'asc';}render();
});
for(const id of ['statusFilter','dateFilter','search'])$(id).addEventListener(id==='search'?'input':'change',()=>{if(id==='dateFilter'&&$('dateFilter').value)setWeekFor($('dateFilter').value);selected.clear();render();});
$('reviewer').addEventListener('input',()=>{rememberReviewer($('reviewer').value);$('reviewer').removeAttribute('aria-invalid');$('adminError').textContent='';});
$('refresh').onclick=async()=>{if($('refresh').disabled)return;$('refresh').disabled=true;selected.clear();try{await refresh(true);}finally{$('refresh').disabled=false;}};
$('search').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();$('refresh').click();}});
$('login').onclick=async()=>{if(admin){await api('logout',{});refreshId++;admin=false;$("saveReceipt").hidden=true;clearHistory();clearReviewer();closeRecord();notificationUI.close();rows=[];selected.clear();if(editing)closeEditor();clearMail();$('recipient').value='';recipient='';$('adminError').textContent='';render();await refresh();}else{$('password').value='';$('loginError').textContent='';$('loginDialog').showModal();}};
$('loginForm').onsubmit=async event=>{event.preventDefault();const button=$('loginForm').querySelector('.primary');button.disabled=true;try{await api('login',{password:$('password').value});$('password').value='';$('loginDialog').close();await refresh();try{recipient=(await api('settings')).recipient;$('recipient').value=recipient;}catch(e){$('adminError').textContent=e.message;}}catch(e){$('loginError').textContent=e.message;}finally{button.disabled=false;}};
document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>$(button.dataset.close).close());
$('approve').onclick=()=>{if(!admin||!selected.size)return;if(!reviewerName())return;if(confirm(`선택한 ${selected.size}명에 대해 발주처의 실제 승인을 확인하셨나요? 최종 승인으로 처리하고 처리자와 시각을 기록합니다.`))return processBulk('approve');};
function requestDelete(items){if(busy||!items.length||items.some(row=>!canEdit(row)))return;if(!actionActor(items))return;if(confirm(`선택한 ${items.length}명의 신청을 삭제할까요? 삭제 후 복구할 수 없습니다.`))return processBulk('delete',items);}
$('delete').onclick=()=>requestDelete(chosen());
$('mail').onclick=async()=>{if(!admin||!selected.size||!reviewerName())return;try{
 recipient=(await api('settings')).recipient;if(!admin)return;mailItems=sortRows(chosen());mailDocument=buildMailDocument(mailItems,reviewerName());
 $('mailRecipient').textContent='수신: '+recipient+' · '+mailItems.length+'명';$('mailBody').value=mailDocument.text;$('mailPreview').innerHTML=mailDocument.html;$('mailError').textContent='';$('mailDialog').showModal();
}catch(e){$('adminError').textContent=e.message;}};
async function copyMailBody(){
 if(!admin||!mailDocument)return false;
 try{
  if(navigator.clipboard?.write&&typeof ClipboardItem!=='undefined'){
   await navigator.clipboard.write([new ClipboardItem({'text/html':new Blob([mailDocument.html],{type:'text/html'}),'text/plain':new Blob([mailDocument.text],{type:'text/plain'})})]);
   if(admin&&mailDocument)$('mailError').textContent='표 포함 본문을 자동 복사했습니다. 메일 본문에 붙여넣기(Ctrl+V) 해 주세요.';
  }else{
   await navigator.clipboard.writeText(mailDocument.text);if(admin&&mailDocument)$('mailError').textContent='텍스트로 복사했습니다. 이 환경에서는 표 서식 복사가 지원되지 않습니다. 표는 이메일 파일로 저장해 주세요.';
  }
  return true;
 }catch(e){if(admin&&mailDocument){$('plainMail').open=true;$('mailBody').focus();$('mailBody').select();$('mailError').textContent='자동 복사 권한을 사용할 수 없습니다. 본문 복사를 다시 누르거나 이메일 파일을 저장해 주세요.';}return false;}
}
$('copyMail').onclick=copyMailBody;
$('openMail').onclick=()=>{
 if(!admin||!mailDocument)return;
 const href=composeMailto(recipient,mailDocument.subject);
 const copying=copyMailBody();
 // Keep the protocol launch inside the original click; never wait for clipboard permission.
 const link=document.createElement('a');link.href=href;$('mailDialog').append(link);link.click();link.remove();
 return copying;
};
$('downloadMail').onclick=()=>{
 if(!admin||!mailDocument)return;
 try{
  const eml=buildDraftEmail(recipient,mailDocument),url=URL.createObjectURL(new Blob([eml],{type:'message/rfc822'}));
  const link=document.createElement('a');link.href=url;link.download='현장_출입신청_요청.eml';$('mailDialog').append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
  $('mailError').textContent='파일 저장을 요청했습니다. 브라우저 다운로드 목록에서 .eml 파일을 열어 주세요. 열리지 않으면 메일 앱 열기와 붙여넣기를 이용해 주세요.';
 }catch(e){$('mailError').textContent='이메일 파일을 저장하지 못했습니다. 메일 앱 열기와 붙여넣기를 이용해 주세요.';}
};
$('recordMail').onclick=()=>{if(!admin||!mailItems.length)return;if(confirm('메일 앱에서 실제로 전송하셨나요? 선택한 신청의 전달 시각을 기록합니다.'))return processBulk('delivered',mailItems,$('mailError'));};
let balanceAccess=false,balanceSequence=0;
const balanceAmount=new Intl.NumberFormat('ko-KR',{maximumFractionDigits:2});
async function loadSolapiBalance(){
 if(!admin)return;
 const sequence=++balanceSequence;
 const amount=$('solapiBalance'),time=$('solapiBalanceTime');
 try{
  const result=await api('solapi-balance');
  if(!admin||sequence!==balanceSequence||!result)return;
  amount.textContent=result.status==='available'&&typeof result.balance==='number'
   ?'솔라피 문자 잔액 '+balanceAmount.format(result.balance)+'원'
   :result.status==='missing'?'솔라피 잔액 · 첫 조회 대기':'솔라피 잔액 확인 불가';
  time.hidden=!result.checkedAt;
  time.textContent=result.checkedAt?'예약 작업 확인: '+historyClock.format(new Date(result.checkedAt)):'';
 }catch{
  if(admin&&sequence===balanceSequence){amount.textContent='솔라피 잔액 확인 불가';time.hidden=true;time.textContent='';}
 }
}
function syncBalanceAccess(){
 if(balanceAccess===admin)return;
 balanceAccess=admin;
 if(admin){void loadSolapiBalance();return;}
 balanceSequence++;
 $('solapiBalance').textContent='솔라피 잔액 확인 중';
 $('solapiBalanceTime').hidden=true;
 $('solapiBalanceTime').textContent='';
}
setInterval(()=>{if(admin&&document.visibilityState==='visible')void loadSolapiBalance();},60000);
let policyLoadSequence=0;
function showNotificationPolicy(policy){
 $('notificationPolicyHint').textContent=`신청 알림 · 문자 ${policy.sms?'자동 발송':'발송 중지'} · 이메일 ${policy.email?'자동 발송':'발송 중지'}`;
 $('notificationPolicyHint').hidden=false;
 $('smsEnabled').checked=policy.sms;
 $('emailEnabled').checked=policy.email;
 if(policy.smsReason==='balance'&&admin)$('notificationPolicyMessage').textContent='솔라피 잔액 부족으로 문자 자동 발송이 중지되었습니다.';
}
async function loadNotificationPolicy(){
 const sequence=++policyLoadSequence;
 try{
  const policy=await api('notification-policy');
  if(sequence!==policyLoadSequence||!policy)return;
  showNotificationPolicy(policy);
  for(const id of ['smsEnabled','emailEnabled','saveNotificationPolicy'])$(id).disabled=!admin;
 }catch{
  if(sequence===policyLoadSequence&&admin)$('notificationPolicyMessage').textContent='알림 설정을 불러오지 못했습니다. 메뉴를 다시 열어 주세요.';
 }
}
$('notificationPolicyPanel').addEventListener('toggle',()=>{
 if(admin&&$('notificationPolicyPanel').open){
  for(const id of ['smsEnabled','emailEnabled','saveNotificationPolicy'])$(id).disabled=true;
  $('notificationPolicyMessage').textContent='';
  void loadNotificationPolicy();
  void loadSolapiBalance();
 }
});
$('notificationPolicyForm').onsubmit=async event=>{
 event.preventDefault();
 if(!admin||$('saveNotificationPolicy').disabled)return;
 const sequence=++policyLoadSequence;
 const ids=['smsEnabled','emailEnabled','saveNotificationPolicy'];
 ids.forEach(id=>$(id).disabled=true);
 try{
  const policy=await api('notification-policy',{sms:$('smsEnabled').checked,email:$('emailEnabled').checked});
  if(admin&&sequence===policyLoadSequence){$('notificationPolicyMessage').textContent='알림 발송 설정을 저장했습니다.';showNotificationPolicy(policy);}
 }catch(error){
  if(admin&&sequence===policyLoadSequence)$('notificationPolicyMessage').textContent=error.message;
 }finally{if(sequence===policyLoadSequence)ids.forEach(id=>$(id).disabled=!admin);}
};
$('settingsForm').onsubmit=async event=>{event.preventDefault();try{recipient=(await api('settings',{recipient:$('recipient').value})).recipient;$('settingsMessage').textContent='수신 주소를 저장했습니다.';}catch(e){$('settingsMessage').textContent=e.message;}};
$('downloadOwn').onclick=()=>{};
$('downloadOwnExcel').onclick=()=>{};
async function downloadWorkbook(detailed=false,seetec=false){
 if(!admin)return;const button=$(seetec?'downloadSeetecExcel':detailed?'downloadDetailedExcel':'downloadExcel');if(button.disabled)return;button.disabled=true;
 const selectedIds=seetec&&selected.size?new Set(selected.keys()):null;
 try{if(!(await api('session')).reviewer)throw Error('다시 관리자 로그인해 주세요.');const data=sortRows((await api('requests')).filter(row=>matchesFilters(row)&&(!selectedIds||selectedIds.has(row.id))));if(!admin)throw Error('다시 관리자 로그인해 주세요.');if(!data.length){toast('다운로드할 내역이 없습니다.');return;}
 const exporter=await import('/xlsx-export.js');const buffer=await (seetec?exporter.createSeetecWorkbook:detailed?exporter.createDetailedWorkbook:exporter.createApplicantWorkbook)(data);if(!admin)return;
 const url=URL.createObjectURL(new Blob([buffer],{type:seetec?'application/vnd.ms-excel':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}));const link=document.createElement('a');link.href=url;link.download=seetec?'Aurora.xls':detailed?'출입신청_상세내역.xlsx':'출입신청_명단.xlsx';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(e){$('adminError').textContent=e.message;}finally{button.disabled=false;}
}
$('downloadExcel').onclick=()=>downloadWorkbook();
$('downloadDetailedExcel').onclick=()=>downloadWorkbook(true);
$('downloadSeetecExcel').onclick=()=>downloadWorkbook(false,true);
for(const [id,delta] of [['weekPrev',-1],['weekNext',1]])$(id).onclick=()=>{weekOffset+=delta;allWeeks=false;$('dateFilter').value='';selected.clear();render();};
$('weekCurrent').onclick=()=>{weekOffset=0;allWeeks=false;$('dateFilter').value='';selected.clear();render();};
$('weekAll').onclick=async()=>{const button=$('weekAll');if(button.disabled)return;allWeeks=true;for(const id of ['statusFilter','dateFilter','search'])$(id).value='';selected.clear();render();button.disabled=true;try{await refresh();}finally{button.disabled=false;}};
document.querySelectorAll('[data-copy-address]').forEach(button=>{
 button.onclick=async()=>{
  button.disabled=true;
  try{await navigator.clipboard.writeText(button.dataset.copyAddress);toast(button.dataset.copyAddress+' · 복사 완료');}
  catch(e){toast('주소 복사를 허용해 주세요. 표시된 검색명을 길게 누르거나 선택해서 복사할 수도 있습니다.');}
  finally{button.disabled=false;}
 };
});
$('siteMapToggle').onclick=()=>{
 const panel=$('siteMapPanel'),image=$('siteMapImage'),open=panel.hidden;
 panel.hidden=!open;$('siteMapToggle').setAttribute('aria-expanded',String(open));
 if(open&&(!image.getAttribute('src')||!$('siteMapError').hidden)){
  $('siteMapError').hidden=true;image.hidden=false;image.src=image.dataset.src;
 }
};
$('siteMapClose').onclick=()=>{$('siteMapPanel').hidden=true;$('siteMapToggle').setAttribute('aria-expanded','false');$('siteMapToggle').focus({preventScroll:true});};
$('siteMapImage').onerror=()=>{$('siteMapImage').hidden=true;$('siteMapError').hidden=false;};
$('siteMapImage').onload=()=>{$('siteMapImage').hidden=false;$('siteMapError').hidden=true;};
const directoryUI=createDirectoryUI({api,onChange(teams){directoryTeams=teams;for(const input of document.querySelectorAll('#people [name=team]')){const value=input.value;const holder=document.createElement('div');holder.innerHTML=markup(fields.find(f=>f[0]==='team'),{team:value});input.replaceWith(holder.querySelector('select'));}}});
const notificationUI=createNotificationUI({api});
function notificationSummary(results){
 const lines=[];
 for(const [channel,label] of [['sms','문자'],['email','이메일']]){
  const group=results.filter(item=>item.channel===channel);
  if(!group.length)continue;
  if(group.some(item=>item.status==='skipped'))lines.push(`${label} · 발송 중지`);
  const failures=group.filter(item=>['failed','unknown'].includes(item.status)||item.delivery_status==='delivery_failed');
  const queued=group.filter(item=>['pending','sending'].includes(item.status));
  const accepted=group.filter(item=>item.status==='sent'&&item.delivery_status!=='delivery_failed');
  if(accepted.length){
   const confirmed=channel==='sms'&&accepted.every(item=>item.delivery_status==='delivered');
   lines.push(confirmed?`${label} 발송 확인 완료 (${accepted.length}건)`:channel==='email'?`이메일 발송 요청 접수 완료 (${accepted.length}건)`:`문자 발송 요청이 접수되었습니다 (${accepted.length}건)`);
  }
  if(queued.length)lines.push(...new Set(queued.map(item=>`${label}: ${item.message||'발송 대기'}`)));
  if(failures.length)lines.push(...new Set(failures.map(item=>`${label}: ${item.delivery_message||item.message||'발송 결과를 확인해 주세요.'}`)));
 }
 return lines.join('\n');
}
async function notifySubmitted({requestId=editing?.id,receipt=null,manual=false}={}){
 if(notificationChecking&&!manual&&!requestId&&!receipt)return;const sequence=++notificationSequence;notificationChecking=true;notificationManualEligible=false;$('notificationManual').hidden=true;const result=$('notificationResult');result.hidden=false;result.className='notification-result';result.textContent=(requestId?'선택한 신청의':'최근 신청의')+' 알림 발송 결과를 조회하고 있습니다…';result.setAttribute('aria-busy','true');$('retryNotifications').hidden=false;$('retryNotifications').disabled=true;$('retryNotifications').textContent='조회 중…';
 try{if(!requestId&&!pendingNotificationIds.length)throw Error('알림 대상 신청을 확인하지 못했습니다.');const data=receipt||await api('notify',requestId?{request_id:requestId}:{ids:pendingNotificationIds,queue_id:pendingNotificationQueue});if(sequence!==notificationSequence)return;if(!Array.isArray(data.results)||!data.results.length)throw Error('발송 결과를 확인하지 못했습니다.');notificationFailures=0;const waiting=data.results.some(r=>r.status==='pending'),errors=data.results.filter(r=>!['sent','skipped'].includes(r.status)||r.delivery_status==='delivery_failed'),failed=errors.some(r=>r.status!=='pending');notificationManualEligible=waiting||errors.some(r=>r.retryable);$('notificationManual').hidden=!(admin&&notificationManualEligible);const deliveryPending=data.results.some(r=>r.channel==='sms'&&r.delivery_status==='pending');result.classList.toggle('notification-error',failed);result.textContent=(requestId?'선택한 신청':'신청은 저장되었습니다.')+'\n'+notificationSummary(data.results);result.textContent+=' · 확인 시각 '+new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date());if(!requestId&&!deliveryPending&&(!errors.length||(!waiting&&!errors.some(r=>r.retryable)))){notificationFinished=true;try{sessionStorage.setItem('permit-pending-notifications',JSON.stringify({ids:pendingNotificationIds,queue_id:pendingNotificationQueue,finished:true}));}catch(e){}}
 }catch(e){if(sequence!==notificationSequence)return;result.classList.add('notification-error');$('notificationManual').hidden=!admin;notificationFailures++;if(['resource-exhausted','auth/too-many-requests'].includes(e.code)||/한도/.test(e.message))notificationFinished=true;result.textContent='알림 결과 조회 오류: '+e.message;}finally{if(sequence===notificationSequence){notificationChecking=false;notificationLastCheckedAt=Date.now();result.setAttribute('aria-busy','false');$('retryNotifications').disabled=false;$('retryNotifications').textContent='알림 발송 결과 확인';}}
}
$('retryNotifications').textContent='알림 발송 결과 확인';
$('retryNotifications').onclick=async()=>{const requestId=editing?.id;const data=await notificationUI.open(requestId?{request_id:requestId,label:(editing.name||'선택한 신청')+' · '+visitPeriod(editing)}:{queue_id:pendingNotificationQueue,label:'최근 신청'});if(data&&requestId===editing?.id)await notifySubmitted({requestId,receipt:data,manual:true});};
try{const saved=JSON.parse(sessionStorage.getItem('permit-pending-notifications')||'null');if(saved?.queue_id&&Array.isArray(saved.ids)&&saved.ids.length&&saved.ids.length<=10){pendingNotificationIds=saved.ids;pendingNotificationQueue=saved.queue_id;notificationFinished=!!saved.finished;$('notificationResult').hidden=false;$('notificationResult').textContent='이전 신청의 알림 발송 결과를 확인할 수 있습니다.';$('retryNotifications').hidden=false;}}catch(e){}
setInterval(()=>{const now=Date.now(),elapsed=now-notificationStartedAt,interval=elapsed<60000?5000:elapsed<300000?15000:30000;if(document.visibilityState==='visible'&&elapsed<600000&&pendingNotificationQueue&&!notificationFinished&&!notificationChecking&&!busy&&!editing&&now-notificationLastCheckedAt>=Math.max(interval,notificationFailures?Math.min(300000,5000*2**Math.min(notificationFailures,6)):0))void notifySubmitted();},5000);
void directoryUI.load();
restoreDraft();render();refresh();void loadNotificationPolicy();
