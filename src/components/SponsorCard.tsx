import { useEffect,useState } from 'react';
import type {EventCategory} from '../types';
type Sponsor={title:string;description:string;url:string;category:string};
export function SponsorCard({category}:{category:EventCategory|'all'}) {
  const [sponsors,setSponsors]=useState<Sponsor[]>([]);
  useEffect(()=>{let active=true;fetch('/api/sponsors').then(r=>r.ok?r.json():[]).then(v=>{if(active&&Array.isArray(v))setSponsors(v);}).catch(()=>{});return()=>{active=false;};},[]);
  // Contextual only: never use medicine or insurance details, identity, or contacts.
  const sponsor=category==='all'||category==='medicine'||category==='insurance'?undefined:sponsors.find(s=>s.category===category);
  if(!sponsor)return null;
  return <aside aria-label="Sponsored content" className="bg-white border rounded-xl p-3 flex items-center justify-between gap-3"><div><p className="text-[10px] uppercase text-[#6B7D76]">Sponsored</p><p className="text-sm font-semibold">{sponsor.title}</p><p className="text-xs text-[#4F625B]">{sponsor.description}</p></div><a className="text-sm font-semibold text-[#2D6A5E] underline" href={sponsor.url} target="_blank" rel="noopener noreferrer sponsored">Learn more</a></aside>;
}
