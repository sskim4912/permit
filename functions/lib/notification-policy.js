export const defaultNotificationPolicy={sms:false,email:true,smsSince:null,emailSince:null,smsReason:'manual'};

export function channelEnabled(policy,channel,created){
 const since=policy[channel+'Since'];
 return policy[channel]===true&&(!since||(created&&created.toMillis()>since.toMillis()));
}
