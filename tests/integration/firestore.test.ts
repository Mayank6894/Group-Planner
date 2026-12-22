import { before, after, beforeEach, test } from 'node:test';
import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc, updateDoc, writeBatch, serverTimestamp, arrayUnion } from 'firebase/firestore';
let env: RulesTestEnvironment;
before(async () => {
  env = await initializeTestEnvironment({projectId:'demo-group-planner', firestore:{rules:readFileSync('firestore.rules','utf8')}});
});
beforeEach(async () => { await env.clearFirestore(); });
after(async () => { await env?.cleanup(); });
const db = (uid: string) => env.authenticatedContext(uid, {email:uid+'@example.test',email_verified:true,phone_verified:true,verified_mobile:'+919000000000'}).firestore();
const event = {title:'Test',description:'',category:'family',ownerId:'owner',ownerName:'Owner',participantIds:['owner'],startDate:'2026-12-21',reminderTime:'10:00',scheduleType:'once',repeatDays:[],notifyBeforeMinutes:0,snoozeDefaultMinutes:10,soundEnabled:true,status:'active',snoozedUntil:'',lastCompletedDate:'',createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
const participant = (uid:string, role:string, code='') => ({uid,displayName:uid,role,inviteCode:code,canEditEvent:role==='organizer',canAssignTasks:role==='organizer',canSplitExpenses:role==='organizer',canUploadMedia:role==='organizer',joinedAt:serverTimestamp(),updatedAt:serverTimestamp()});
const invitation = {eventId:'event',eventTitle:'Test',inviterId:'owner',inviterName:'Owner',inviteeName:'Friend',inviteePhoneMasked:'***0000',assignedRole:'participant',canEditEvent:false,canAssignTasks:false,canSplitExpenses:false,canUploadMedia:false,status:'pending',acceptedByUid:'',createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
async function createEvent(invite=false) {
  const owner=db('owner'); const batch=writeBatch(owner);
  batch.set(doc(owner,'events','event'),event);
  batch.set(doc(owner,'events','event','participants','owner'),participant('owner','organizer'));
  if(invite) batch.set(doc(owner,'invites','inv_test'),invitation);
  await assertSucceeds(batch.commit());
}
test('create event and invite atomically, join with a valid invite and notification', async () => {
  await createEvent(true);
  const guest=db('guest'); const batch=writeBatch(guest);
  batch.update(doc(guest,'invites','inv_test'),{status:'accepted',acceptedByUid:'guest',updatedAt:serverTimestamp()});
  batch.set(doc(guest,'events','event','participants','guest'),participant('guest','participant','inv_test'));
  batch.update(doc(guest,'events','event'),{participantIds:arrayUnion('guest'),updatedAt:serverTimestamp()});
  batch.set(doc(guest,'users','owner','notifications','join_guest'),{id:'join_guest',eventId:'event',senderUid:'guest',senderName:'Guest',title:'Joined',message:'Guest joined',kind:'invite',read:false,createdAt:serverTimestamp()});
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDoc(doc(guest,'events','event')));
  await assertFails(updateDoc(doc(guest,'events','event','participants','guest'),{role:'organizer',updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(doc(guest,'events','event'),{ownerId:'guest',updatedAt:serverTimestamp()}));
});
test('strangers and unauthenticated users cannot read events', async () => {
  await createEvent();
  await assertFails(getDoc(doc(db('stranger'),'events','event')));
  await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(),'events','event')));
});
test('owner cannot inject unsupported schedules, corrupt types or alter ownership', async () => {
  await createEvent();const owner=db('owner');
  await assertSucceeds(updateDoc(doc(owner,'events','event'),{title:'Updated',updatedAt:serverTimestamp()}));
  for(const changes of [{scheduleType:'invalid'}, {title:123}, {title:'x'.repeat(121)}, {ownerId:'other'}, {createdAt:serverTimestamp()}, {extra:true}]) {
    await assertFails(updateDoc(doc(owner,'events','event'),{...changes,updatedAt:serverTimestamp()}));
  }
});
test('users cannot read another private profile or write server-only collections', async () => {
  await env.withSecurityRulesDisabled(async context => {await setDoc(doc(context.firestore(),'users','owner'),{email:'private@example.test'});});
  await assertFails(getDoc(doc(db('guest'),'users','owner')));
  await assertFails(setDoc(doc(db('guest'),'otpChallenges','guest'),{codeHash:'bogus'}));
  await assertFails(setDoc(doc(db('guest'),'pushTokenOwners','fake'),{uid:'guest'}));
});
test('permanent group event creates approved participants and prevents membership spoofing',async()=>{
  await env.withSecurityRulesDisabled(async c=>{await setDoc(doc(c.firestore(),'groups','group'),{name:'Family',ownerId:'owner',memberIds:['owner','guest'],memberNames:{owner:'Owner',guest:'Guest'}});});
  const owner=db('owner'),guest=db('guest');
  await assertFails(setDoc(doc(guest,'groups','other'),{ownerId:'guest',memberIds:['guest']}));
  await assertSucceeds(getDoc(doc(guest,'groups','group')));
  await assertFails(getDoc(doc(db('stranger'),'groups','group')));
  const batch=writeBatch(owner);
  batch.set(doc(owner,'events','event'),{...event,groupId:'group',participantIds:['owner','guest'],scheduleType:'monthly'});
  batch.set(doc(owner,'events','event','participants','owner'),participant('owner','organizer'));
  batch.set(doc(owner,'events','event','participants','guest'),{...participant('guest','participant'),canSplitExpenses:true,canUploadMedia:true});
  await assertSucceeds(batch.commit());
  await assertSucceeds(getDoc(doc(guest,'events','event')));
  const state={uid:'guest',lastCompletedDate:'2026-12-21',completedDates:['2026-12-21'],snoozedUntil:'',seenDate:'2026-12-21',updatedAt:serverTimestamp()};
  await assertSucceeds(setDoc(doc(guest,'events','event','memberStates','guest'),state));
  await assertFails(setDoc(doc(owner,'events','event','memberStates','guest'),{...state,lastCompletedDate:''}));
  await assertFails(setDoc(doc(db('stranger'),'events','event','memberStates','stranger'),{...state,uid:'stranger'}));
  await assertFails(updateDoc(doc(guest,'events','event'),{snoozedUntil:'2026-12-21T12:00:00Z',updatedAt:serverTimestamp()}));
  await assertSucceeds(getDoc(doc(owner,'events','event','memberStates','guest')));
});
test('server media registry prevents creating metadata for another event or uploader', async () => {
  await createEvent();
  await env.withSecurityRulesDisabled(async c => {
    for (const [id,eventId,uploadedByUid] of [['legit.jpg','event','owner'],['other.jpg','other','owner'],['foreign.jpg','event','guest']]) {
      await setDoc(doc(c.firestore(),'mediaUploads',id),{eventId,uploadedByUid,kind:'photo',mimeType:'image/jpeg',sizeBytes:100});
    }
  });
  const owner=db('owner');
  const media=(file:string)=>({kind:'photo',fileName:file,mimeType:'image/jpeg',url:'/api/media/'+file,caption:'',sizeBytes:100,uploadedByUid:'owner',uploadedByName:'Owner',createdAt:serverTimestamp()});
  await assertSucceeds(setDoc(doc(owner,'events','event','media','legit'),media('legit.jpg')));
  await assertFails(setDoc(doc(owner,'events','event','media','duplicate'),media('legit.jpg')));
  await assertFails(setDoc(doc(owner,'events','event','media','legit'),{...media('legit.jpg'),sizeBytes:999}));
  for (const file of ['other.jpg','foreign.jpg','missing.jpg']) {
    await assertFails(setDoc(doc(owner,'events','event','media',file.split('.')[0]),media(file)));
  }
});

test('expense form can record payer as settled, guest settles only own share, removed users cannot edit', async () => {
  await createEvent(true);
  const owner=db('owner'),guest=db('guest');
  await env.withSecurityRulesDisabled(async c => {
    await updateDoc(doc(c.firestore(),'events','event'),{participantIds:['owner','guest']});
    await setDoc(doc(c.firestore(),'events','event','participants','guest'),{...participant('guest','participant'),canSplitExpenses:true});
  });
  const expense={title:'Lunch',amount:120,currency:'INR',paidByUid:'owner',paidByName:'Owner',splitAmongUids:['owner','guest'],settledUids:['owner'],createdByUid:'owner',createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
  await assertSucceeds(setDoc(doc(owner,'events','event','expenses','lunch'),expense));
  await assertFails(setDoc(doc(owner,'events','event','expenses','fake'),{...expense,settledUids:['owner','guest']}));
  await assertFails(updateDoc(doc(guest,'events','event','expenses','lunch'),{paidByUid:'stranger',updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(doc(guest,'events','event','expenses','lunch'),{splitAmongUids:['owner','stranger'],updatedAt:serverTimestamp()}));
  await assertSucceeds(updateDoc(doc(guest,'events','event','expenses','lunch'),{settledUids:arrayUnion('guest'),updatedAt:serverTimestamp()}));
  await assertFails(updateDoc(doc(guest,'events','event','expenses','lunch'),{settledUids:[],updatedAt:serverTimestamp()}));
});

test('profile email must match verified identity', async () => {
  const owner=db('owner');
  const profile={uid:'owner',fullName:'Owner',email:'owner@example.test',mobileNumber:'+919000000000',gender:'prefer-not-to-say',otpVerified:true,notificationsEnabled:false,createdAt:serverTimestamp(),updatedAt:serverTimestamp()};
  await assertFails(setDoc(doc(owner,'users','owner'),{...profile,email:'stranger@example.test'}));
  await assertSucceeds(setDoc(doc(owner,'users','owner'),profile));
  await assertFails(updateDoc(doc(owner,'users','owner'),{email:'stranger@example.test',updatedAt:serverTimestamp()}));
});
