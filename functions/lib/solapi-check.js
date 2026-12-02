import {createHmac,randomBytes} from 'node:crypto';
async function solapiBalanceResponse(config,{fetchImpl=fetch}={}){
 const api=config?.solapi;if(!api?.apiKey||!api?.apiSecret)throw Error('솔라피 API Key와 Secret 설정이 필요합니다.');
 const date=new Date().toISOString(),salt=randomBytes(16).toString('hex'),signature=createHmac('sha256',api.apiSecret).update(date+salt).digest('hex');
 let response;try{response=await fetchImpl('https://api.solapi.com/cash/v1/balance',{method:'GET',headers:{Authorization:`HMAC-SHA256 apiKey=${api.apiKey}, date=${date}, salt=${salt}, signature=${signature}`},signal:AbortSignal.timeout(12000)});}catch(e){throw Error('솔라피 인증 조회 서버에 연결하지 못했습니다. 문자 발송은 하지 않았습니다.');}
 if(!response.ok){let code='unknown',detail='';try{const data=await response.json();const value=data.errorCode||data.code;if(typeof value==='string'&&/^[A-Za-z0-9_.-]{1,80}$/.test(value)&&!value.includes(api.apiKey)&&!value.includes(api.apiSecret))code=value;if(typeof data.errorMessage==='string'){detail=data.errorMessage.split(api.apiKey).join('[REDACTED]').split(api.apiSecret).join('[REDACTED]').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,'[EMAIL]').replace(/[\r\n]/g,' ').slice(0,250);}}catch(e){}throw Error(`솔라피 인증 조회 오류 (HTTP ${response.status}, ${code}). ${detail} GitHub Secret의 API Key·Secret 및 솔라피 허용 IP를 확인해 주세요.`);}

 return response;
}


export async function checkSolapi(config,options){
 await solapiBalanceResponse(config,options);
 return true;
}
export async function readSolapiBalance(config,options){
 const data=await (await solapiBalanceResponse(config,options)).json();
 if(typeof data.balance!=='number'||!Number.isFinite(data.balance)||data.balance<0)throw Error('솔라피 현금 잔액을 확인하지 못했습니다.');
 return data.balance;
}

export async function saveSolapiBalance({db,config,Timestamp,readBalance=readSolapiBalance}){
  let balance=null;
  try{balance=await readBalance(config);}catch{}
  const status=balance===null?'unavailable':'available';
  await db.doc('settings/solapiBalance').set({status,balance,checked_at:Timestamp.now()});
  return status;
}
