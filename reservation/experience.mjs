// RM-015 — aides de présentation du portail public. Aucune décision de disponibilité ici :
// le serveur reste la seule autorité ; ces fonctions ne lisent que les horaires publiés.
const dayKeys=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const services=['lunch','dinner'];
export function shiftDay(date,count){const d=new Date(date+'T12:00Z');d.setUTCDate(d.getUTCDate()+count);return d.toISOString().slice(0,10);}
const weekday=date=>dayKeys[new Date(date+'T12:00Z').getUTCDay()];
// Vrai seulement si le restaurant a explicitement publié ce service comme fermé ce jour-là.
export function serviceClosed(profile,date,service){
 const day=Array.isArray(profile?.openingHours)?profile.openingHours.find(d=>d?.day===weekday(date)):null;
 return day?.[service]?.enabled===false;
}
export function dayClosed(profile,date){return services.every(s=>serviceClosed(profile,date,s));}
const fmt=(options)=>new Intl.DateTimeFormat('fr-FR',{timeZone:'UTC',...options});
const short=fmt({weekday:'short'}),num=fmt({day:'numeric'}),month=fmt({month:'short'}),long=fmt({weekday:'long',day:'numeric',month:'long'});
const clean=text=>text.replace(/\.$/,'');
// Jours proposés en raccourci : de la date du serveur jusqu'à l'horizon publié, 14 jours au plus.
export function quickDays(profile,count=14){
 const today=profile?.today;if(!/^\d{4}-\d{2}-\d{2}$/.test(String(today)))return [];
 const horizon=Math.max(0,Number(profile.horizonDays)||0),total=Math.min(count,horizon+1),out=[];
 for(let i=0;i<total;i++){
  const date=shiftDay(today,i),at=new Date(date+'T12:00Z');
  out.push({date,top:i===0?'Auj.':i===1?'Dem.':clean(short.format(at)),day:num.format(at),month:clean(month.format(at)),label:(i===0?'Aujourd’hui, ':i===1?'Demain, ':'')+long.format(at),closed:dayClosed(profile,date)});
 }
 return out;
}
// Alternatives proposées quand aucun créneau n'est réservable : autre service le même jour, puis jour ouvert suivant.
export function alternatives(profile,draft){
 const other=draft.service==='lunch'?'dinner':'lunch',out=[];
 if(!serviceClosed(profile,draft.date,other))out.push({action:'altService',service:other,label:other==='lunch'?'Voir le midi':'Voir le soir',icon:other==='lunch'?'sun':'moon'});
 const last=shiftDay(profile.today,Math.max(0,Number(profile.horizonDays)||0));
 for(let date=shiftDay(draft.date,1);date<=last;date=shiftDay(date,1)){
  if(dayClosed(profile,date))continue;
  const service=serviceClosed(profile,date,draft.service)?other:draft.service;
  out.push({action:'altDay',date,service,label:date===shiftDay(profile.today,1)?'Voir demain':'Voir le '+long.format(new Date(date+'T12:00Z')),icon:'calendar-days'});break;
 }
 return out;
}
// Heure locale Europe/Paris -> instant UTC (gère l'heure d'été sans bibliothèque).
export function parisInstant(date,time){
 const [y,m,d]=date.split('-').map(Number),[h,mi]=time.split(':').map(Number),wanted=Date.UTC(y,m-1,d,h,mi);
 const parts=at=>Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(at)).map(p=>[p.type,p.value]));
 let guess=wanted;for(let i=0;i<2;i++){const p=parts(guess),seen=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);guess+=wanted-seen;}
 return new Date(guess);
}
const stamp=d=>d.toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
const escapeText=v=>String(v??'').replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\r?\n/g,'\\n');
function fold(line){const out=[];let rest=line;while(rest.length>73){out.push(rest.slice(0,73));rest=' '+rest.slice(73);}out.push(rest);return out.join('\r\n');}
// Fichier agenda local : aucune donnée envoyée, aucun lien personnel (jeton) inclus.
export function calendarFile({reference,name,date,time,party,address='',now=new Date()}){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(String(date))||!/^\d{2}:\d{2}$/.test(String(time)))throw Error('Date ou horaire invalide.');
 const ref=String(reference||'').replace(/[^A-Za-z0-9-]/g,'').slice(0,40)||'reservation';
 const lines=['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//RestoManager//Portail public//FR','CALSCALE:GREGORIAN','METHOD:PUBLISH','BEGIN:VEVENT','UID:'+ref+'@restomanager.public','DTSTAMP:'+stamp(now),'DTSTART:'+stamp(parisInstant(date,time)),'SUMMARY:'+escapeText('Table réservée — '+String(name||'Restaurant').slice(0,120)),'DESCRIPTION:'+escapeText(Number(party)+' personne'+(Number(party)>1?'s':'')+' · Référence '+ref+'. Retrouvez votre réservation avec votre lien personnel.')];
 if(String(address).trim())lines.push('LOCATION:'+escapeText(String(address).trim().slice(0,300)));
 lines.push('END:VEVENT','END:VCALENDAR');
 return lines.map(fold).join('\r\n')+'\r\n';
}
