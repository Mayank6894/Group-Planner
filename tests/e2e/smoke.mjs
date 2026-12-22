import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import packagedChromium from '@sparticuz/chromium';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
assert(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST,'Emulators required; never run against production');
const app=initializeApp({projectId:'demo-group-planner'}), auth=getAuth(app), db=getFirestore(app);
const users=[{uid:'e2e-owner',name:'Owner',email:'owner@example.test',mobile:'+919000000001'},{uid:'e2e-guest',name:'Guest',email:'guest@example.test',mobile:'+919000000002'}];
for(const user of users){
  try{await auth.deleteUser(user.uid);}catch{}
  await auth.createUser({uid:user.uid,email:user.email,emailVerified:true,password:'Example123!',displayName:user.name});
  await auth.setCustomUserClaims(user.uid,{phone_verified:true,verified_mobile:user.mobile});
  await db.collection('users').doc(user.uid).set({uid:user.uid,fullName:user.name,email:user.email,mobileNumber:user.mobile,gender:'prefer-not-to-say',otpVerified:true,notificationsEnabled:false,createdAt:new Date(),updatedAt:new Date()});
}
const port=3812,base='http://127.0.0.1:'+port;
const server=spawn(process.execPath,['--import','tsx','server.ts'],{env:{...process.env,PORT:String(port),NODE_ENV:'development',GROUP_PLANNER_TEST_EMULATOR:'true',VITE_FIREBASE_TEST_EMULATORS:'true',DISABLE_HMR:'true'},stdio:'inherit'});
let browser;
try {
  for(let i=0;i<60;i++){try{if((await fetch(base+'/api/health')).ok)break;}catch{}await sleep(500);}
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||await packagedChromium.executablePath(),headless:true,args:['--no-sandbox']});
  const ownerContext=await browser.newContext({viewport:{width:1280,height:900}}),guestContext=await browser.newContext({viewport:{width:390,height:844}});
  const owner=await ownerContext.newPage(),guest=await guestContext.newPage();
  const login=async(page,user)=>{
    await page.goto(base);
    await page.evaluate(async({email})=>{const {signInTestAccount}=await import('/src/testAuth.ts');await signInTestAccount(email,'Example123!');},{email:user.email});
    await page.getByRole('button',{name:'Groups',exact:true}).waitFor({timeout:20000});
  };
  await login(owner,users[0]);await login(guest,users[1]);
  await owner.getByRole('button',{name:'Groups',exact:true}).click();
  await owner.getByLabel('Group name').fill('E2E Family');
  await owner.getByRole('button',{name:'Create group',exact:true}).click();
  await owner.getByRole('button',{name:'New group reminder'}).waitFor({timeout:20000});
  const group=(await db.collection('groups').where('name','==','E2E Family').get()).docs[0];
  assert(group,'Group document created');
  await guest.getByRole('button',{name:'Groups',exact:true}).click();
  await guest.getByLabel('Invitation code or link').fill(group.data().inviteCode);
  await guest.getByRole('button',{name:'Request to join'}).click();
  await guest.getByText('Join request sent.',{exact:false}).waitFor();
  await owner.getByRole('button',{name:'Approve',exact:true}).click();
  await owner.getByText('Member approved.',{exact:true}).waitFor();
  await owner.getByRole('button',{name:'New group reminder'}).click();
  await owner.locator('#evt-title').fill('E2E monthly reminder');
  await owner.locator('#evt-repeat').selectOption('monthly');
  await owner.getByRole('button',{name:'Create & Sync Reminder',exact:true}).click();
  await owner.getByText('E2E monthly reminder',{exact:true}).first().waitFor({timeout:20000});
  const event=(await db.collection('events').where('title','==','E2E monthly reminder').get()).docs[0];
  assert(event,'Reminder saved');
  assert.equal(event.data().scheduleType,'monthly');
  assert.deepEqual(event.data().participantIds.sort(),['e2e-guest','e2e-owner']);
  await guest.getByRole('button',{name:'Reminders',exact:true}).click();
  await guest.getByText('E2E monthly reminder',{exact:true}).first().waitFor({timeout:20000});
  await guest.getByText('E2E monthly reminder',{exact:true}).first().click();
  await sleep(1000);
  const state=await event.ref.collection('memberStates').doc('e2e-guest').get();
  assert(state.exists,'Opening reminder saved guest receipt');
  // Owner uses the actual expense form; database rules must accept it.
  await owner.getByText('E2E monthly reminder',{exact:true}).first().click();
  await owner.getByRole('button',{name:/^Split \(/}).click();
  await owner.getByPlaceholder('Expense item (e.g. Pharmacy refill, Dinner)').fill('E2E lunch');
  await owner.getByPlaceholder('Amount',{exact:true}).fill('120');
  await owner.getByLabel('Paid by').selectOption('e2e-owner');
  await owner.getByLabel('Guest',{exact:true}).check();
  await owner.getByRole('button',{name:'Add Expense',exact:true}).click();
  await owner.getByText('E2E lunch',{exact:true}).waitFor({timeout:20000});
  let expense;
  for(let i=0;i<50&&!expense;i++){
    expense=(await event.ref.collection('expenses').where('title','==','E2E lunch').get()).docs[0]?.data();
    if(!expense)await sleep(200);
  }
  assert(expense,'Expense was committed to Firestore');
  assert.deepEqual(expense.settledUids,['e2e-owner']);
  assert(expense.splitAmongUids.includes('e2e-guest'));
  // Authenticate real API calls using only emulator fixture tokens.
  const token=async page=>page.evaluate(async()=>{const {auth}=await import('/src/firebase.ts');return auth.currentUser.getIdToken();});
  const ownerToken=await token(owner),guestToken=await token(guest);
  await guest.getByRole('button',{name:/^Split \(/}).click();
  await guest.getByRole('button',{name:/Guest: Mark/}).click();
  await guest.getByRole('button',{name:'Guest: Settled'}).waitFor();
  // Upload a small original test PNG through the real file input.
  await owner.getByRole('button',{name:/^Media \(/}).click();
  await owner.getByPlaceholder('Optional caption or context note...').fill('E2E attachment');
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j0ZkAAAAASUVORK5CYII=','base64');
  await owner.locator('input[type=file]').setInputFiles({name:'pixel.png',mimeType:'image/png',buffer:pixel});
  let attachment;
  for(let i=0;i<50&&!attachment;i++){
    attachment=(await event.ref.collection('media').get()).docs[0];
    if(!attachment)await sleep(200);
  }
  assert(attachment,'Media metadata committed');
  const mediaUrl=base+attachment.data().url;
  assert.equal((await fetch(mediaUrl)).status,401);
  const response=await fetch(mediaUrl,{headers:{Authorization:'Bearer '+guestToken,Range:'bytes=-5'}});
  assert.equal(response.status,206);
  assert.equal((await response.arrayBuffer()).byteLength,5);

  const api=(url,token,body)=>fetch(base+url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});
  const blocked=await api('/api/groups/'+group.id+'/remove',guestToken,{uid:'e2e-owner'});
  assert.equal(blocked.status,403,'Member cannot remove organizer');
  // Add >150 group event memberships to verify the former removal cap is gone.
  const additional=Array.from({length:151},(_,i)=>db.collection('events').doc('cleanup-event-'+i));
  const batch=db.batch();
  for(const ref of additional)batch.set(ref,{...event.data(),groupId:group.id,ownerId:'e2e-owner',ownerName:'Owner',participantIds:['e2e-owner','e2e-guest'],title:'Archived cleanup fixture',status:'archived'});
  batch.set(additional[0].collection('tasks').doc('pending'),{title:'Open work',assigneeUid:'e2e-guest',completed:false});
  await batch.commit();
  const removed=await api('/api/groups/'+group.id+'/remove',ownerToken,{uid:'e2e-guest'});
  assert.equal(removed.status,200,await removed.text());
  assert.equal((await db.collection('events').where('groupId','==',group.id).where('participantIds','array-contains','e2e-guest').get()).size,0);
  assert.equal((await additional[0].collection('tasks').doc('pending').get()).data().assigneeUid,'e2e-owner');
  assert(!(await event.ref.collection('memberStates').doc('e2e-guest').get()).exists);
  assert(!(await group.ref.get()).data().memberIds.includes('e2e-guest'));
  const exportResponse=await fetch(base+'/api/account/export',{headers:{Authorization:'Bearer '+guestToken}});
  assert.equal(exportResponse.status,200);
  const deletion=await api('/api/account/delete',guestToken,{});
  assert.equal(deletion.status,200,await deletion.text());
  assert(!(await db.collection('users').doc('e2e-guest').get()).exists);
  assert.equal((await fetch(base+'/api/missing')).status,404);

  assert.equal((await fetch(base+'/account-deletion')).status,200);
  assert.equal((await fetch(base+'/api/sponsors')).status,200);
  console.log('E2E PASS: desktop owner + mobile guest, create group, request and approve, monthly group reminder, member seen receipt, expense split and settlement, private media upload/download, role protection, 151-event group removal, open-task reassignment, data export/account deletion, release web endpoints');
} finally {await browser?.close();server.kill('SIGTERM');}
