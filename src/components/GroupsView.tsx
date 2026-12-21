import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Plus, Users, Copy, Share2, UserPlus } from 'lucide-react';
import { db } from '../firebase';
import { GROUP_CATEGORIES, type SharedGroup, type GroupCategory, type UserProfile } from '../types';
import { groupApi } from '../services/groupApi';

type JoinRequest = {uid:string;name:string;status:'pending'|'approved'|'rejected'};
const inputClass = 'w-full rounded-xl border border-[#CED9D2] bg-white px-3 py-2 text-sm';
const buttonClass = 'rounded-xl bg-[#2D6A5E] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50';
export function GroupsView({profile,onNewReminder}:{profile:UserProfile;onNewReminder:(group:SharedGroup)=>void}) {
  const [groups,setGroups]=useState<SharedGroup[]>([]);
  const [selected,setSelected]=useState('');
  const [requests,setRequests]=useState<JoinRequest[]>([]);
  const [name,setName]=useState('');
  const [category,setCategory]=useState<GroupCategory>('Family');
  const [code,setCode]=useState(()=>new URLSearchParams(location.search).get('groupInvite') || '');
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const group=groups.find(g=>g.id===selected);
  const isOwner=group?.ownerId===profile.uid;
  useEffect(()=>onSnapshot(query(collection(db,'groups'),where('memberIds','array-contains',profile.uid)),s=>setGroups(s.docs.map(d=>({id:d.id,...d.data()} as SharedGroup))),e=>setError(e.message)),[profile.uid]);
  useEffect(()=>{
    setRequests([]);
    if(!group || !isOwner) return;
    return onSnapshot(query(collection(db,'groups',group.id,'requests'),where('status','==','pending')),s=>setRequests(s.docs.map(d=>d.data() as JoinRequest)),e=>setError(e.message));
  },[group?.id,isOwner]);
  const action=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');setNotice('');try{await fn();}catch(e){setError(e instanceof Error?e.message:'Please retry.');}finally{setBusy(false);}};
  const share=async()=>{
    if(!group)return;
    const url=new URL(location.origin);url.searchParams.set('groupInvite',group.inviteCode);
    if(navigator.share) await navigator.share({title:`Join ${group.name}`,text:'Request to join my Group Planner group',url:url.toString()});
    else await navigator.clipboard.writeText(url.toString());
    setNotice('Invitation shared or copied.');
  };
  return <section className="space-y-5 max-w-5xl">
    <div className="flex items-center gap-3"><Users className="w-7 h-7 text-[#2D6A5E]"/><div><h1 className="text-2xl font-bold">My Groups</h1><p className="text-sm text-[#4F625B]">Create a permanent group and reuse it for shared reminders.</p></div></div>
    {error&&<p role="alert" className="rounded-lg bg-red-50 text-red-800 p-3 text-sm">{error}</p>}
    {notice&&<p role="status" className="rounded-lg bg-green-50 text-green-800 p-3 text-sm">{notice}</p>}
    <div className="grid md:grid-cols-2 gap-4">
      <form className="bg-white border rounded-2xl p-4 space-y-3" onSubmit={e=>{e.preventDefault();void action(async()=>{const r=await groupApi<{id:string}>('/api/groups',{name,category});setSelected(r.id);setName('');setNotice('Group created. Share its invite link to add members.');});}}>
        <h2 className="font-semibold">Create a shared group</h2>
        <label className="block text-sm">Group name<input required value={name} maxLength={80} onChange={e=>setName(e.target.value)} className={inputClass} placeholder="Family, office team…"/></label>
        <label className="block text-sm">Category<select value={category} onChange={e=>setCategory(e.target.value as GroupCategory)} className={inputClass}>{GROUP_CATEGORIES.map(c=><option key={c}>{c}</option>)}</select></label>
        <button type="submit" className={buttonClass} disabled={busy||!name.trim()}><Plus className="inline w-4 h-4 mr-1"/>Create group</button>
      </form>
      <form className="bg-white border rounded-2xl p-4 space-y-3" onSubmit={e=>{e.preventDefault();void action(async()=>{let invite=code.trim();try{invite=new URL(invite).searchParams.get('groupInvite')||invite;}catch{};await groupApi('/api/groups/join',{inviteCode:invite});setCode('');setNotice('Join request sent. Wait for the organizer to approve it.');});}}>
        <h2 className="font-semibold">Join a group</h2>
        <label className="block text-sm">Invitation code or link<input required value={code} onChange={e=>setCode(e.target.value)} className={inputClass}/></label>
        <button disabled={busy||!code.trim()} className={buttonClass}><UserPlus className="inline w-4 h-4 mr-1"/>Request to join</button>
      </form>
    </div>
    <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">{groups.map(g=><button key={g.id} type="button" onClick={()=>setSelected(g.id)} className={`text-left bg-white rounded-xl border p-4 ${selected===g.id?'border-[#2D6A5E] ring-1 ring-[#2D6A5E]':'border-[#DDE5DF]'}`}><p className="font-semibold">{g.name}</p><p className="text-xs text-[#4F625B]">{g.category} · {g.memberIds.length} members</p></button>)}</div>
    {!groups.length&&<p className="text-sm text-[#4F625B]">No groups yet. Create one or request to join.</p>}
    {group&&<div className="bg-white rounded-2xl border p-5 space-y-4">
      <h2 className="font-bold text-lg">{group.name}</h2>
      {isOwner&&<div className="flex flex-wrap gap-2">
        <button type="button" className={buttonClass} onClick={()=>onNewReminder(group)}>New group reminder</button>
        <button type="button" disabled={busy} className="border rounded-xl px-3 py-2 text-sm" onClick={()=>void action(async()=>{await navigator.clipboard.writeText(group.inviteCode);setNotice('Invite code copied.');})}><Copy className="inline w-4 h-4 mr-1"/>Copy code</button>
        <button type="button" disabled={busy} className="border rounded-xl px-3 py-2 text-sm" onClick={()=>void action(share)}><Share2 className="inline w-4 h-4 mr-1"/>Share invitation</button>
      </div>}
      <h3 className="font-semibold text-sm">Members</h3>
      {group.memberIds.map(uid=><div key={uid} className="flex items-center justify-between gap-3 border-b py-2"><span className="text-sm">{group.memberNames[uid]||'Member'} {uid===group.ownerId?'· Organizer':''}</span>{uid!==group.ownerId&&(isOwner||uid===profile.uid)&&<button disabled={busy} className="text-red-700 text-sm" type="button" onClick={()=>{if(confirm(uid===profile.uid?'Leave this group?':'Remove this member from the group and its reminders?'))void action(async()=>{await groupApi(`/api/groups/${group.id}/remove`,{uid});setNotice('Membership updated.');});}}>{uid===profile.uid?'Leave':'Remove'}</button>}</div>)}
      {isOwner&&<><h3 className="font-semibold text-sm">Pending join requests</h3>{requests.length===0&&<p className="text-sm text-[#4F625B]">No pending requests.</p>}{requests.map(r=><div key={r.uid} className="flex items-center justify-between gap-2"><span className="text-sm">{r.name}</span><div className="flex gap-2"><button disabled={busy} className={buttonClass} onClick={()=>void action(async()=>{await groupApi(`/api/groups/${group.id}/moderate`,{uid:r.uid,approve:true});setNotice('Member approved.');})}>Approve</button><button disabled={busy} className="border rounded-xl px-3 text-sm" onClick={()=>void action(async()=>{await groupApi(`/api/groups/${group.id}/moderate`,{uid:r.uid,approve:false});setNotice('Request declined.');})}>Decline</button></div></div>)}</>}</div>}
  </section>;
}
