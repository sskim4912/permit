export function validateNotificationConfig(config){
 if(!config||typeof config!=='object'||Array.isArray(config))throw Error('PERMIT_NOTIFICATION_CONFIG must be a JSON object.');
 const services=[['solapi',['apiKey','apiSecret','from']],['microsoft365',['tenantId','clientId','clientSecret','sender']],['brevo',['apiKey','sender']]];
 if(!services.some(([service])=>config[service]))throw Error('Configure SOLAPI, Brevo or Microsoft 365 before deploying notifications.');
 for(const [service,keys] of services){if(!(service in config))continue;for(const key of keys)if(typeof config[service]?.[key]!=='string'||!config[service][key].trim())throw Error(`PERMIT_NOTIFICATION_CONFIG needs ${service}.${key}.`);}
 if(config.solapi&&!/^0\d{8,10}$/.test(config.solapi.from.replace(/\D/g,'')))throw Error('SOLAPI needs a valid registered sender number.');
 if(config.brevo&&!/^[^\s@<>;,]+@[^\s@<>;,]+[.][^\s@<>;,]+$/.test(config.brevo.sender))throw Error('Brevo needs a verified sender email address.');
 return config;
}
export function enabledChannels(config){const channels=[];if(config?.solapi)channels.push('sms');if(config?.brevo||config?.microsoft365)channels.push('email');return channels.length?channels:['sms','email'];}

export function withBrevoSecrets(config,{apiKey='',sender=''}={}){
 const key=apiKey.trim(),address=sender.trim();
 if(!key||!address)return config;
 return {...config,brevo:{apiKey:key,sender:address}};
}
