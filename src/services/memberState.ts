import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { db } from '../firebase';
import type { GroupEvent, MemberReminderState } from '../types';
import { getZonedClock } from '../utils/scheduling';
import { getTodayDateString } from '../utils/notifications';
export function isSharedReminder(event:GroupEvent) { return !!event.groupId || event.participantIds.length>1; }
export function reminderDate(event:GroupEvent, now=new Date()) {
  return event.scheduleType==='once' ? event.startDate : getZonedClock(now,event.timeZone||Intl.DateTimeFormat().resolvedOptions().timeZone)?.date || getTodayDateString(now);
}
export function personalReminder(event:GroupEvent,state?:MemberReminderState):GroupEvent {
  if (!isSharedReminder(event) || event.status==='archived') return event;
  const done=state?.lastCompletedDate||'';
  return {...event,lastCompletedDate:done,completedDates:state?.completedDates||[],snoozedUntil:state?.snoozedUntil||'',status:event.status==='completed'||(event.scheduleType==='once'&&done===event.startDate)?'completed':'active'};
}
export async function updateMemberReminder(event:GroupEvent,uid:string,action:'seen'|'toggle'|'complete'|'snooze',minutes=10) {
  const ref=doc(db,'events',event.id,'memberStates',uid);
  const day=reminderDate(event);
  await runTransaction(db,async tx=>{
    const old=(await tx.get(ref)).data() as MemberReminderState|undefined;
    const state={uid,lastCompletedDate:old?.lastCompletedDate||'',completedDates:old?.completedDates||[],
      snoozedUntil:old?.snoozedUntil||'',seenDate:day,updatedAt:serverTimestamp()};
    if(action==='toggle'||action==='complete'){
      const completed=action==='complete'||state.lastCompletedDate!==day;
      state.lastCompletedDate=completed?day:'';
      state.completedDates=state.completedDates.filter(d=>d!==day);
      if(completed)state.completedDates=[...state.completedDates,day].slice(-60);
      state.snoozedUntil='';
    }
    if(action==='snooze')state.snoozedUntil=new Date(Date.now()+minutes*60000).toISOString();
    tx.set(ref,state);
  });
}
