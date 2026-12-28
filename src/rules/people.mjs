// People: accounts, the main managers, personal details and photos.
import { teamOrder } from '../words.mjs'

const photoMatches=(type,bytes)=>{
  if(type==='image/png')return bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'
  if(type==='image/jpeg')return bytes.subarray(0,3).toString('hex')==='ffd8ff'
  if(type==='image/webp')return bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'
  return false
}

export function peopleRules({store,rights,isOwner,reschedule,leaveTeam,moment,atomic,ownerIds}) {
  function release(actor,id) {
    store.people.removeOwner(id)
    store.people.logOwner(id,actor,'released')
  }
  return {
    context(id) {
      const team = store.teams.membership(id)
      const deputy=team?.role==='employee' && Boolean(store.teams.deputySeat(team.team_id,id))
      return {accountId:id,rights:rights.read(id),role:isOwner(id)?'owner':team?.role||'employee',team,deputy}
    },
    roster(context) {
      const rows=store.people.roster(context.role,context.team?.team_id??null)
      const places=new Map([...new Set(rows.map(row=>row.team_name))].sort((a,b)=>teamOrder(a||'',b||'')).map((name,index)=>[name,index]))
      return rows.sort((a,b)=>places.get(a.team_name)-places.get(b.team_name))
    },
    visibleProfile(viewer,target,context) {
      return store.people.profile(target,viewer,context.role,context.team?.team_id??null)
    },
    owners:()=>store.people.owners(),
    ownerChanges:()=>store.people.ownerChanges(),
    removedPeople:()=>store.people.removed(),
    isRemoved:id=>Boolean(store.people.removal(id)),
    // The account and its history stay. Pilot sign-in details live in another database, so its caller
    // passes a step that runs in the same transaction and may refuse before anything is written.
    removePerson(actor,data,step=()=>{}) {
      const id=data.get('accountId')
      return reschedule(actor,'removal',()=>{
        const person=store.people.named(id)
        if(!isOwner(actor)||!person||store.people.removal(id))return 'האדם לא נמצא או שכבר הוסר.'
        if(isOwner(id))return 'כדי להסיר מנהל ראשי, יש לבטל קודם את התפקיד שלו.'
        const refused=step(id)
        if(refused)return refused
        leaveTeam(actor,id)
        store.people.remove(id,actor)
        store.people.endSessions(id)
        store.people.endKeys(id)
        // Declining keeps the original invitation list. A deleted list would open the activity to the whole team.
        const upcoming=store.events.upcomingOf(id,moment())
        for(const event of upcoming){
          store.events.declineAlways(event.id,id)
          if(event.created_by!==id)store.notices.alert(event.created_by,event.team_id,`חסר משתתף עקב הסרה מהארגון · ${person.name} · ${event.title}`)
        }
      })
    },
    restorePerson(actor,data,step=()=>{}) {
      const id=data.get('accountId')
      return atomic(()=>{
        if(!isOwner(actor)||!store.people.removal(id))return 'האדם לא נמצא ברשימת המוסרים.'
        const refused=step(id)
        if(refused)return refused
        store.people.restore(actor,id)
      })
    },
    // Transfer appoints the other person and releases the actor in one step.
    appointOwner(actor,data) {
      const id=data.get('accountId')
      return reschedule(actor,'owner',()=>{
        if(!isOwner(actor)||!store.people.named(id)||store.people.removal(id))return 'יש לבחור אדם פעיל מהארגון.'
        if(isOwner(id))return 'האדם שנבחר כבר מנהל ראשי.'
        leaveTeam(actor,id)
        store.people.addOwner(id)
        store.people.logOwner(id,actor,'appointed')
        if(data.get('transfer')==='1')release(actor,actor)
      })
    },
    releaseOwner(actor,data) {
      const id=data.get('accountId')
      return reschedule(actor,'owner',()=>{
        if(!isOwner(actor)||!isOwner(id))return 'האדם שנבחר אינו מנהל ראשי.'
        if(ownerIds().length===1)return 'בארגון חייב להיות לפחות מנהל ראשי אחד. מנו קודם מנהל נוסף.'
        release(actor,id)
      })
    },
    rename(id,data) {
      const first=data.get('firstName')?.trim(),last=data.get('lastName')?.trim()
      if(!first||!last||first.length>60||last.length>60)return 'יש להזין שם פרטי ושם משפחה באורך תקין.'
      store.people.rename(first,last,id)
    },
    profileDetails(id) {
      return store.people.details(id)
    },
    registrationDetails(viewer,target) {
      if(viewer!==target&&!isOwner(viewer))return undefined
      return store.people.registration(target)
    },
    profilePhoto(id) {
      return store.people.photo(id)
    },
    async savePhoto(id,data) {
      const remove=data.has('removePhoto'),file=data.get('photo')
      if(!remove&&!file?.size)return 'יש לבחור תמונה.'
      let photo=null,type=null
      if(!remove){
        if(file.size>256*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))return 'יש לבחור תמונת PNG, JPEG או WebP עד 256 ק״ב.'
        photo=Buffer.from(await file.arrayBuffer());type=file.type
        if(!photoMatches(type,photo))return 'תוכן הקובץ אינו תואם לסוג התמונה.'
      }
      store.people.savePhoto(id,type,photo)
    },
    async saveProfile(id,data) {
      const first=data.get('firstName')?.trim(),last=data.get('lastName')?.trim()
      if(!first||!last||first.length>60||last.length>60)return 'יש להזין שם פרטי ושם משפחה באורך תקין.'
      const identity=data.get('identityNumber')?.trim()??null,personal=data.get('personalNumber')?.trim()??null
      if((identity?.length||0)>30||(personal?.length||0)>30)return 'מספר זיהוי יכול לכלול עד 30 תווים.'
      const file=data.get('photo')
      let photo=null,type=null
      if(file?.size){
        if(file.size>256*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))return 'יש לבחור תמונת PNG, JPEG או WebP עד 256 ק״ב.'
        photo=Buffer.from(await file.arrayBuffer());type=file.type
        if(!photoMatches(type,photo))return 'תוכן הקובץ אינו תואם לסוג התמונה.'
      }
      atomic(()=>{
        store.people.rename(first,last,id)
        store.people.saveNumbers(id,identity,personal,identity,personal)
        if(photo||data.has('removePhoto'))store.people.replacePhoto(type,photo,id)
      })
    },
    fullName:id=>store.people.fullName(id)
  }
}
