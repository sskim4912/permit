import {test} from 'node:test';
import assert from 'node:assert/strict';
import {defaultTeams,validateTeams,teamLabel} from '../lib/directory.js';
import {buildPlan,buildSmsText,sendTask,dispatchTasks,DeliveryError,validateInput,jobId} from '../lib/notifications.js';
const records=defaultTeams.slice(0,2).map((team,i)=>({team:team.name,team_id:team.id,author_name:'신청자',visit_date:'2026-10-31',visit_end_date:'2026-10-31',name:'방문자'+i,purpose:'점검 <script>alert(1)</script>',gate:'서문',birth:'1990-01-01',owner_key:'secret',phone:'010-0000-0000'}));
const config=()=>({solapi:{apiKey:'test-key',apiSecret:'test-secret',from:'010-0000-0001'},microsoft365:{tenantId:'test-tenant',clientId:'test-client',clientSecret:'test-secret',sender:'sender@example.com'}});
test('directory validates two contacts per team and compact labels',()=>{assert.equal(validateTeams(defaultTeams).length,11);assert.equal(teamLabel(defaultTeams[0]),'관리팀 이재훈, 김성석');assert.throws(()=>validateTeams([{...defaultTeams[0],contacts:[{name:'bad'}]}]));assert.throws(()=>validateTeams([defaultTeams[0],defaultTeams[0]]));});
test('server resolves only selected teams, escapes email HTML and never sends ownership keys',()=>{const tasks=buildPlan(records,defaultTeams);assert.equal(tasks.length,8);assert.equal(tasks.filter(t=>t.team==='관리팀').length,4);assert.ok(tasks[0].html.includes('&lt;script&gt;'));assert.ok(!tasks[0].html.includes('secret'));assert.ok(!tasks[0].html.includes('방문자1'));assert.equal(tasks[0].to,'01095710010');assert.throws(()=>buildPlan([{...records[0],team:'위조'}],defaultTeams));assert.equal(jobId(['b','a']),jobId(['a','b']));});
test('notification inputs reject duplicate IDs, unbounded batches and missing ownership',()=>{const valid={ids:['a'.repeat(20)],ownerKey:'e'.repeat(64)};assert.equal(validateInput(valid),valid);assert.throws(()=>validateInput({...valid,ids:[...valid.ids,...valid.ids]}));assert.throws(()=>validateInput({...valid,ownerKey:''}));});
test('SOLAPI uses HMAC, registered sender and server-chosen recipient; rejected and unknown sends differ',async()=>{const task=buildPlan(records.slice(0,1),defaultTeams)[0];let call;const provider=await sendTask(task,config(),{fetchImpl:async(url,options)=>{call={url,...options};return {ok:true,json:async()=>({groupInfo:{_id:'group-test',count:{registeredSuccess:1}}})};}});assert.equal(provider,'group-test');assert.match(call.headers.Authorization,/^HMAC-SHA256 apiKey=test-key/);assert.equal(JSON.parse(call.body).messages[0].to,task.to);assert.equal(JSON.parse(call.body).messages[0].from,'01000000001');await assert.rejects(()=>sendTask(task,config(),{fetchImpl:async()=>({ok:true,json:async()=>({failedMessageList:[{}]})})}),e=>e.retryable&&!e.uncertain);await assert.rejects(()=>sendTask(task,config(),{fetchImpl:async()=>{throw Error('timeout');}}),e=>!e.retryable&&e.uncertain);});
test('Microsoft 365 obtains an app token and accepts Graph 202 without reading an empty response',async()=>{const task=buildPlan(records.slice(0,1),defaultTeams).find(t=>t.channel==='email'),calls=[];const result=await sendTask(task,config(),{deliveryKey:'test-delivery',fetchImpl:async(url,options)=>{calls.push({url,...options});if(calls.length===1)return {ok:true,json:async()=>({access_token:'fake-token'})};return {ok:true,status:202,headers:{get:()=> 'graph-request'}};}});assert.equal(result,'graph-request');assert.match(calls[0].url,/login.microsoftonline.com/);assert.match(String(calls[0].body),/client_credentials/);assert.equal(calls[1].headers.Authorization,'Bearer fake-token');assert.equal(JSON.parse(calls[1].body).message.toRecipients[0].emailAddress.address,task.to);assert.equal(JSON.parse(calls[1].body).message.body.contentType,'HTML');});
test('progress survives partial failure; retry skips completed recipients and ambiguous prior sends',async()=>{const tasks=buildPlan(records.slice(0,1),defaultTeams);let sends=0,writes=0;await dispatchTasks({id:'job',tasks,save:async()=>{writes++;},send:async task=>{sends++;if(task.channel==='email')throw new DeliveryError('missing configuration');return 'receipt';}});assert.equal(sends,4);assert.equal(tasks.filter(t=>t.status==='sent').length,2);assert.ok(writes>=8);await dispatchTasks({id:'job',tasks,save:async()=>{},send:async()=>{sends++;return 'receipt';}});assert.equal(sends,6);assert.ok(tasks.every(t=>t.status==='sent'));tasks[0].status='sending';await dispatchTasks({id:'job',tasks,save:async()=>{},send:async()=>{throw Error('must not send');}});assert.equal(tasks[0].status,'unknown');assert.equal(tasks[0].retryable,false);});
test('missing channels produce errors rather than false completion',async()=>{for(const task of [buildPlan(records,defaultTeams)[0],buildPlan(records,defaultTeams).find(t=>t.channel==='email')])await assert.rejects(()=>sendTask(task,{}),e=>e instanceof DeliveryError&&e.retryable);});

test('SOLAPI can be configured before Microsoft 365 and incomplete supplied services are rejected',async()=>{
 const {validateNotificationConfig,enabledChannels}=await import('../lib/config.js');const sms={solapi:config().solapi};assert.equal(validateNotificationConfig(sms),sms);assert.deepEqual(enabledChannels(sms),['sms']);assert.deepEqual(enabledChannels(config()),['sms','email']);assert.throws(()=>validateNotificationConfig({}));assert.throws(()=>validateNotificationConfig({solapi:{apiKey:'fake'}}));assert.throws(()=>validateNotificationConfig({...sms,microsoft365:{}}));
});

test('SOLAPI connection check uses a read-only balance API and never sends a message',async()=>{
 const {checkSolapi}=await import('../lib/solapi-check.js');let call;assert.equal(await checkSolapi(config(),{fetchImpl:async(url,options)=>{call={url,...options};return {ok:true};}}),true);assert.equal(call.url,'https://api.solapi.com/cash/v1/balance');assert.equal(call.method,'GET');assert.equal(call.body,undefined);assert.match(call.headers.Authorization,/^HMAC-SHA256/);await assert.rejects(()=>checkSolapi(config(),{fetchImpl:async()=>({ok:false,status:401})}),/HTTP 401/);
});


test('compact SMS includes only team, first visitor start date/name and team count',()=>{
 const rows=[{...records[0],visit_date:'2026-11-23',visit_end_date:'2026-11-27',name:'배주영'}, {...records[0],name:'다른방문자'}];
 assert.equal(buildSmsText('관리팀',rows),'[출입신청] 관리팀 11/23 배주영 2명.');
 const tasks=buildPlan(rows,defaultTeams);
 assert.ok(tasks.filter(t=>t.channel==='sms').every(t=>t.text==='[출입신청] 관리팀 11/23 배주영 2명.'));
 assert.ok(tasks.find(t=>t.channel==='email').html.includes('2026-11-27'));
 assert.ok(!tasks[0].text.includes('https://'));
 const long=buildSmsText('아주긴요청팀'.repeat(20),[{...rows[0],name:'긴이름😀'.repeat(30)}]);
 assert.ok(Buffer.byteLength(long,'utf8')<=90);assert.ok(!long.includes('�'));assert.match(long,/^\[출입신청\].*11\/23.*1명\.$/);
});

test('SOLAPI sends SMS without LMS subject and rejects oversized legacy messages before sending',async()=>{
 const task=buildPlan(records.slice(0,1),defaultTeams)[0];let payload;
 await sendTask(task,config(),{fetchImpl:async(url,options)=>{payload=JSON.parse(options.body);return {ok:true,json:async()=>({groupInfo:{_id:'sms-test'}})};}});
 assert.equal(payload.messages[0].type,'SMS');assert.equal(payload.messages[0].text,task.text);assert.ok(!('subject' in payload.messages[0]));
 await assert.rejects(()=>sendTask({...task,text:'가'.repeat(31)},config(),{fetchImpl:async()=>{assert.fail('oversized SMS must not reach provider');}}),e=>e instanceof DeliveryError&&!e.retryable&&!e.uncertain);
});

test('Brevo receives the same plain text as SMS and returns the accepted message ID',async()=>{
 const {validateNotificationConfig,enabledChannels}=await import('../lib/config.js');
 const tasks=buildPlan(records.slice(0,1),defaultTeams);
 const task=tasks.find(item=>item.channel==='email'),sms=tasks.find(item=>item.channel==='sms');
 const settings=validateNotificationConfig({solapi:config().solapi,brevo:{apiKey:'test-brevo-key',sender:'permit@example.com'}});
 assert.deepEqual(enabledChannels(settings),['sms','email']);
 const result=await sendTask(task,settings,{fetchImpl:async(url,options)=>{
  assert.equal(url,'https://api.brevo.com/v3/smtp/email');
  assert.equal(options.headers['api-key'],'test-brevo-key');
  const body=JSON.parse(options.body);
  assert.equal(body.textContent,sms.text);
  assert.equal(body.htmlContent,undefined);
  assert.equal(body.to[0].email,task.to);
  return {ok:true,status:201,json:async()=>({messageId:'brevo-message-test'})};
 }});
 assert.equal(result,'brevo-message-test');
});

test('separate Brevo secrets preserve the existing SMS settings',async()=>{
 const {withBrevoSecrets,validateNotificationConfig,enabledChannels}=await import('../lib/config.js');
 const existing={solapi:config().solapi};
 assert.equal(withBrevoSecrets(existing,{apiKey:'test-brevo'}),existing);
 assert.equal(withBrevoSecrets(existing,{sender:'permit@example.com'}),existing);
 const combined=validateNotificationConfig(withBrevoSecrets(existing,{apiKey:' test-brevo ',sender:' permit@example.com '}));
 assert.equal(combined.solapi,existing.solapi);
 assert.deepEqual(combined.brevo,{apiKey:'test-brevo',sender:'permit@example.com'});
 assert.deepEqual(enabledChannels(combined),['sms','email']);
});

test('SMS cutoff excludes requests created at or before reactivation',async()=>{
 const {channelEnabled,defaultNotificationPolicy}=await import('../lib/notification-policy.js');
 const stamp=ms=>({toMillis:()=>ms});
 assert.equal(channelEnabled(defaultNotificationPolicy,'sms',stamp(11)),false);
 const policy={...defaultNotificationPolicy,sms:true,smsSince:stamp(10)};
 assert.equal(channelEnabled(policy,'sms',stamp(9)),false);
 assert.equal(channelEnabled(policy,'sms',stamp(10)),false);
 assert.equal(channelEnabled(policy,'sms',stamp(11)),true);
 assert.equal(channelEnabled(policy,'email',stamp(9)),true);
});

test('SMS balance guard reads available cash and rejects an unknown balance',async()=>{
 const {readSolapiBalance}=await import('../lib/solapi-check.js');
 assert.equal(await readSolapiBalance(config(),{fetchImpl:async()=>({ok:true,json:async()=>({balance:19,point:500})})}),19);
 await assert.rejects(()=>readSolapiBalance(config(),{fetchImpl:async()=>({ok:true,json:async()=>({point:500})})}),/잔액/);
});

test('cash balance snapshot records the amount or an unavailable state without sending',async()=>{
 const {saveSolapiBalance}=await import('../lib/solapi-check.js');
 const saved=[];
 const db={doc(path){assert.equal(path,'settings/solapiBalance');return {set:async data=>saved.push(data)};}};
 const Timestamp={now:()=>123};
 assert.equal(await saveSolapiBalance({db,Timestamp,readBalance:async()=>12340.5}),'available');
 assert.equal(await saveSolapiBalance({db,Timestamp,readBalance:async()=>{throw Error('offline');}}),'unavailable');
 assert.deepEqual(saved,[{status:'available',balance:12340.5,checked_at:123},{status:'unavailable',balance:null,checked_at:123}]);
});
