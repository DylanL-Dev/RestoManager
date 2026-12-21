// RM372: protected hosted recipe only; caller owns auth, ref pin and window.
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const LAB='6a750000-0000-4000-8000-000000000001';
export const SHA='d0ee8cdff6eed448c7f5f7ffbd7b1075943c85f5';
function need(ok,phase){ if(!ok) throw new Error(phase); }
export async function rehearse({candidate,fixture,restaurant,reception,gateway,clock=Date.now,onPhase=()=>{}}) {
  need(candidate===SHA,'Candidat inattendu');
  const {name,room,key,date,time,starts,expires,actor}=fixture;
  need(/^RM372QA-[A-Za-z0-9-]{8,64}$/.test(name) && /^98\d{4}$/.test(room) &&
    UUID.test(key) && /^\d{4}-\d\d-\d\d$/.test(date) && /^\d\d:\d\d$/.test(time) &&
    Number.isFinite(starts) && starts>clock() && expires-clock()>4*60000 && expires-clock()<=20*60000,'Fixture ou fenêtre invalide');
  const paris=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Paris',dateStyle:'short',timeStyle:'short'}).format(starts);
  need(paris===date+' '+time,'Créneau incohérent');
  need(restaurant.active && reception.active && restaurant.tenant===LAB && reception.tenant===LAB &&
    restaurant.role==='fb_admin' && reception.role==='reception' &&
    UUID.test(actor) && reception.id===actor && UUID.test(restaurant.id) && restaurant.id!==actor,'Identités QA inattendues');
  const req={name,room,guests:2,date,time,notes:null};
  const match=r=>r.restaurant_id===LAB && r.guest_name===name && r.hotel_room===room &&
    r.party_size===2 && Date.parse(r.starts_at)===starts && UUID.test(r.id);
  const rows=async()=>{
    const r=await restaurant.rows({name,room});
    need(Array.isArray(r)&&r.length<=1&&r.every(match),'Identité de la réservation QA non vérifiable');
    return r;
  };
  let writeAttempted=false,id,step='Absence de réservation préexistante';
  try {
    need((await rows()).length===0,step);
    step='Disponibilité Réception';
    const slots=await gateway().evaluateSlots(req,[{date,time}]);
    need(slots?.length===1 && slots[0].state==='available',step);
    need((await rows()).length===0,'La disponibilité a laissé une réservation');
    onPhase(step);
    step='Confirmation et réessai sans doublon';
    writeAttempted=true;
    const first=await gateway().confirm(req);
    id=first.reservation?.id;
    need(first.ok && UUID.test(id),step);
    const again=await gateway().confirm(req);
    need(again.ok && again.reservation?.id===id && (await rows())[0]?.id===id,step);
    onPhase(step);
    step='Suivi et signalement unique reçu au Restaurant';
    const entries=await gateway().reservations({from:date,days:1});
    need(entries.length===1 && entries[0].id===id && entries[0].client===name &&
      entries[0].hotelRoom===room && UUID.test(entries[0].editVersion),step);
    await gateway().manage('notify',entries[0]);
    await gateway().manage('notify',entries[0]);
    const alerts=await restaurant.alerts({id,name,room});
    need(alerts.length===1 && alerts[0].reservation_id===id && alerts[0].restaurant_id===LAB &&
      alerts[0].guest_name===name && alerts[0].hotel_room===room && alerts[0].event_type==='reception_request',step);
    onPhase(step);
    step='Annulation depuis Réception';
    await gateway().manage('cancel',entries[0]);
    need((await rows())[0]?.status==='cancelled',step);
    onPhase(step);
  } catch { throw new Error(step); }
  finally {
    if(writeAttempted) {
      try {
        const [row]=await rows();
        if(row) {
          need(!id||id===row.id,'Identifiant divergent');
          if(row.status!=='cancelled') await restaurant.cancel(row.id);
          const [cancelled]=await rows();
          need(cancelled?.id===row.id && cancelled.status==='cancelled','Annulation de nettoyage non vérifiée');
          await restaurant.remove(row.id);
        }
        need((await rows()).length===0,'Résidu');
        onPhase('Nettoyage de la réservation fictive vérifié');
      } catch { throw new Error('Nettoyage non confirmé : conserver le lot bloqué et vérifier uniquement la fixture QA'); }
    }
  }
}
