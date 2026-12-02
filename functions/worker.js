import {reconcileNotificationHistory} from './lib/history.js';
import {checkSolapi,saveSolapiBalance} from './lib/solapi-check.js';
import {initializeApp} from 'firebase-admin/app';
import {getFirestore,Timestamp} from 'firebase-admin/firestore';
import {validateNotificationConfig,withBrevoSecrets} from './lib/config.js';
import {processNotificationQueue} from './lib/queue.js';
let db;
try{
 let config;try{config=JSON.parse(process.env.PERMIT_NOTIFICATION_CONFIG||'');}catch(e){throw Error('GitHub의 PERMIT_NOTIFICATION_CONFIG 형식을 확인해 주세요.');}
 const brevo={apiKey:process.env.PERMIT_BREVO_API_KEY,sender:process.env.PERMIT_BREVO_SENDER};
 if(Boolean(brevo.apiKey)!==Boolean(brevo.sender))console.warn('Brevo 별도 설정은 API 키와 발신 주소가 모두 등록되면 사용합니다.');
 config=validateNotificationConfig(withBrevoSecrets(config,brevo));
 if(process.argv.includes('--check-solapi')){
  try{await checkSolapi(config);console.log('솔라피 인증 조회 성공. 시험 문자와 이메일은 발송하지 않았습니다.');}
  catch(error){if(process.argv.includes('--check-only'))throw error;console.warn('솔라피 인증 조회를 확인하지 못했습니다. 이메일 대기열 처리를 계속합니다.');}
 }
 if(process.argv.includes('--check-only')){console.log('::notice title=SOLAPI connection verified::SOLAPI authentication succeeded. This check did not send any messages.');}else{
 initializeApp({projectId:'permit-daesan-461e8'});db=getFirestore();
 let result;
 try{result=await processNotificationQueue({db,Timestamp,config});}
 finally{
  try{
   const status=await saveSolapiBalance({db,config,Timestamp});
   console.log('::notice title=SOLAPI balance snapshot::Balance status stored: '+status);
  }catch{console.warn('솔라피 잔액 상태를 저장하지 못했습니다.');}
 }
 console.log(`알림 처리 완료: 조회 ${result.scanned}개, 처리 ${result.processed}개. 수신자와 비밀값은 로그에 기록하지 않습니다.`);
 if(process.argv.includes('--reconcile-history')){const history=await reconcileNotificationHistory({db,Timestamp,config});console.log(`::notice title=Notification delivery audit::${JSON.stringify(history)}`);}
 console.log(`::notice title=Notification queue result::Scanned ${result.scanned}; processed ${result.processed}; attempted ${result.attempted}; provider accepted ${result.accepted}; failed ${result.failed}; unknown ${result.unknown}.`);
 }
}catch(error){const message=error.code===7?'Firestore 데이터 접근 권한이 필요합니다. GitHub 배포 서비스 계정에 Cloud Datastore User 역할을 추가해 주세요.':error.code?'알림 작업의 Firestore 연결을 확인해 주세요.':error.message;console.error(message);if(process.env.GITHUB_ACTIONS==='true')console.log('::error title=Notification worker failed::'+message.replace(/%/g,'%25').replace(/\r/g,'%0D').replace(/\n/g,'%0A'));process.exitCode=1;
}finally{if(db)await db.terminate();}
