export const HISTORY_FIELDS={
 visit_date:'방문 시작일',visit_end_date:'방문 종료일',purpose:'방문목적',team:'요청팀',gate:'출입위치',
 company:'소속 회사',name:'방문자 이름',birth:'생년월일',phone:'휴대전화',plate:'차량번호',
 vehicle_type:'차종',vehicle_name:'차명',role:'탑승 구분',shoes:'안전화',lunch:'점심신청',status:'상태'
};
export const HISTORY_RESULTS={
 created:'접수 완료',updated:'수정 완료',delivered:'발주처 전달',deleted:'삭제 완료',
 gaisu_requested:'가이수 신청',gaisu_approved:'가이수 승인',final_approved:'최종 승인',failed:'수정 실패',approval_failed:'승인 실패'
};
export const FAILURE_REASONS={
 conflict:'다른 변경과 충돌했습니다. 새로고침 후 다시 확인해 주세요.',
 locked:'현재 상태에서 처리할 수 없습니다.',
 denied:'접근 권한을 확인해 주세요.'
};
export function visitRange(row){
 return [row.visit_date,row.visit_end_date||row.visit_date];
}
export function editFailureReason(error){
 return error.code==='aborted'||/변경되었습니다/.test(error.message)?'conflict':
  error.code==='permission-denied'?'denied':/승인 대기 신청만 수정|최종 승인 후에는 관리자/.test(error.message)?'locked':'';
}
