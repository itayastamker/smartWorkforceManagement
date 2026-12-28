// Activities: invitations, the answers to them and replacing someone who cannot take part.
import { timesOf, readableStamp } from './wording.mjs'
import { createHash } from 'node:crypto'
import { parseDateInput, parseTimeInput } from '../date-time-input.mjs'
import { rankStaff } from '../event-ranking.mjs'

export function eventRules({store,shifts,nameOf,reschedule,moment,rights,today,isOwner}) {
  function announce(event,cancelled=false){
    const message=(cancelled?'ביטול זימון':'זימון')+' · '+event.title+' · '+timesOf(event.start_at,event.end_at)
    store.notices.tellInvitedOwners(message,event.id)
    store.notices.tellInvitedMembers(event.id,message,event.id,event.team_id)
  }
  // Shows what the new activity does to the schedule. The digest ties the approval to exactly these changes.
  function replacementPreview(event,movable){
    const changed=store.trial(()=>{
      for(const id of movable)store.events.acceptFor(event.id,id)
      return shifts.compare()
    })
    const rest=8*3600000,from=Date.parse(event.start_at+'Z')-rest,until=Date.parse(event.end_at+'Z')+rest
    const direct=changed.filter(row=>row.starts<until&&row.stops>from&&row.before.some(id=>movable.includes(id)&&!row.after.includes(id)))
    const names=ids=>ids.map(nameOf)
    return {
      token:createHash('sha256').update(JSON.stringify(changed)).digest('hex'),others:changed.length-direct.length,
      rows:direct.map(row=>({title:row.title,starts:row.starts,stops:row.stops,missing:row.missing,
        out:names(row.before.filter(id=>!row.after.includes(id))),in:names(row.after.filter(id=>!row.before.includes(id)))}))
    }
  }
  // Nothing is saved until the manager approves the proposed replacements.
  function withPreview(save){
    let preview=null
    const propose=(event,movable,afterReply,data)=>{
      if(!movable.length)return
      const proposal=replacementPreview(event,movable)
      if(data.get('replace')===proposal.token)return
      preview={...proposal,afterReply,changed:data.has('replace')}
      throw preview
    }
    try{return save(propose)}
    catch(error){
      if(!preview||error!==preview)throw error
      return {preview}
    }
  }
  return {
    pendingInvites(id){
      return store.events.invitesOf(id)
    },
    replyToInvite(id,data){
      const eventId=Number(data.get('eventId')),answer=data.get('answer')
      if(!['accepted','declined'].includes(answer))return 'יש לבחור אישור או דחייה.'
      return reschedule(id,'event',()=>{
        const event=this.pendingInvites(id).find(e=>e.id===eventId)
        if(!event)return 'הזימון כבר נענה או בוטל.'
        if(answer==='accepted'){
          if(event.end_at<=moment())return 'הפעילות כבר הסתיימה.'
          const starts=Date.parse(event.start_at+'Z'),stops=Date.parse(event.end_at+'Z')
          if(this.savedShifts({role:'owner'},{person:id}).some(shift=>shift.locked&&shift.start<stops&&shift.stop>starts))
            return 'כבר התחילה משמרת שלך שחופפת לפעילות. יש לפנות למנהל.'
          const first=event.start_at.slice(0,10)
          const last=new Date(Date.parse(event.end_at+'Z')-1).toISOString().slice(0,10)
          if(this.approvedAbsences(id,{role:'employee'},first,last).some(absence=>absence.starts<stops&&absence.stops>starts))
            return 'לא ניתן לאשר השתתפות בזמן היעדרות מאושרת.'
        }
        if(answer==='accepted'&&store.events.conflict(id,eventId,event.end_at,event.start_at))
          return 'כבר אישרת פעילות אחרת בשעות האלה.'
        store.events.reply(answer,eventId,id)
        store.notices.readEvent(id,eventId)
        const person=store.people.fullName(id)
        const result=answer==='accepted'?'אישור השתתפות':'דחיית זימון'
        store.notices.alert(event.created_by,event.team_id,result+' · '+person.first_name+' '+person.last_name+' · '+event.title)
      })
    },
    // Everyone invited, including people who declined and still need a replacement.
    eventPeople(eventId){
      return store.events.people(eventId)
    },
    eventResponses(eventId){
      return store.events.responses(eventId)
    },
    // With a person, only that person's activities are returned, in every team.
    eventAssignments(context,start,end,person=null){
      return store.events.assignments(end,start+'T00:00',person,context.role,context.team?.team_id??null,person)
    },
    // A confirmed activity stays on the person's own calendar after a promotion or a transfer.
    personalEvents(context,start,end) {
      const team=context.team?.team_id??null,id=context.accountId
      return store.events.personal(id,end,start+'T00:00',context.role,team,context.role,team)
    },
    events(context,start='0001-01-01',end='9999-12-31') {
      return store.events.visibleTo(context.accountId??null,context.role,context.role,end,start+'T00:00',context.role,context.team?.team_id??null,context.role,context.accountId??null,context.role)
    },
    busyActivities:(team,from,to)=>store.events.busy(team,from,to),
    createEvent(id,context,data) {
      if(!rights.read(id).includes(data.get('draft')?'fillEvent':'createEvent'))return 'אין הרשאה להוסיף פעילות.'
      const title=data.get('title')?.trim(),team=Number(data.get('team'))
      const start=parseDateInput(data.get('start')),end=parseDateInput(data.get('end')),from=parseTimeInput(data.get('fromTime')),to=parseTimeInput(data.get('toTime'))
      if(!title||title.length>100||!start||!end||!from||!to||!Number.isSafeInteger(team))return 'יש להזין שם, צוות ותאריכים ושעות תקינים.'
      const startAt=start+'T'+from,endAt=end+'T'+to
      if(startAt>=endAt)return 'שעת הסיום צריכה להיות אחרי שעת ההתחלה.'
      if(start<today()||endAt<=moment())return 'אי אפשר להוסיף פעילות שכבר עברה.'
      if(context.role==='manager'&&team!==context.team?.team_id)return 'אפשר להוסיף פעילות רק לצוות שלך.'
      return withPreview(propose=>reschedule(id,'event',()=>{
        const current=this.context(id)
        if(current.role!=='owner'&&current.team?.team_id!==team)return 'אין הרשאה לצוות הזה.'
        const draft=data.get('draft')
        const needed=Number(data.get('needed'))
        if((draft||data.has('needed')||data.get('send'))&&(!Number.isSafeInteger(needed)||needed<1))return 'יש להזין מספר משתתפים חיובי.'
        if(draft){
          const pending=this.staffingQueue(current).find(s=>String(s.id)===draft)
          if(!pending||pending.team_id!==team||pending.needed!==needed||pending.title!==title||pending.start_at!==startAt||pending.end_at!==endAt)
            return 'הבקשה נסגרה או שפרטיה השתנו. יש לפתוח אותה מחדש.'
        }
        if(data.get('send')){
          if(draft||current.role!=='owner'||!store.teams.managerOf(team))return 'יש לבחור צוות עם מנהל כדי להעביר אליו את השיבוץ.'
          const manager=store.teams.managerOf(team).account_id
          if(manager===id)return 'הצוות הזה בניהולך. אפשר לבחור את המשתתפים ולשמור את הפעילות ישירות.'
          if(!rights.read(manager).includes('fillEvent'))return 'יש להעניק למנהל הרשאה לשיבוץ פעילות שהתקבלה.'
          store.notices.alert(manager,team,'משימה חדשה לשיבוץ · '+title+' · '+readableStamp(startAt)+' · נדרשים '+needed)
          store.events.askForStaff(team,title,startAt,endAt,needed,id)
          return
        }
        const mode=data.get('audience')||'all'
        const available=new Set(store.teams.employees(team).map(row=>row.account_id))
        const chosen=mode==='all'?[...available]:[...new Set(data.getAll('participant'))]
        const requestReplies=current.role!=='owner'&&!draft
        const invitedOwners=requestReplies?[...new Set(data.getAll('inviteOwner'))]:[]
        if(invitedOwners.some(key=>!isOwner(key)))return 'המנהל הראשי שנבחר השתנה. יש לרענן את הדף.'
        if(!['all','selected'].includes(mode)||(!chosen.length&&!invitedOwners.length)||chosen.some(key=>!available.has(key)))
          return 'יש לבחור לפחות משתתף אחד מהצוות שנבחר.'
        chosen.push(...invitedOwners)
        const mandatory=[...new Set(data.getAll('mandatory'))]
        if(mandatory.some(key=>!chosen.includes(key)))return 'כל משתתפי החובה צריכים להיות משובצים.'
        if(needed&&chosen.length!==needed)return 'מספר המשתתפים שנבחרו צריך להתאים לכמות הנדרשת.'
        const ranked=rankStaff(this,id,data)
        if(!ranked)return 'טווח הפעילות אינו תקין.'
        const blocked=ranked.find(p=>chosen.includes(p.id)&&p.reason&&!p.movable)
        if(blocked)return 'לא ניתן לשבץ את '+nameOf(blocked.id)+' עקב '+blocked.reason+'. יש לרענן את ההמלצות.'
        const inserted=store.events.create(title,startAt,endAt,id,team)
        if(!inserted)return 'הצוות שנבחר לא קיים.'
        for(const key of chosen){
          store.events.addParticipant(inserted.id,key)
          if(requestReplies)store.events.askParticipant(inserted.id,key)
        }
        store.events.saveNeeds(inserted.id,chosen.length,JSON.stringify(mandatory))
        const movable=ranked.filter(p=>chosen.includes(p.id)&&p.movable).map(p=>p.id)
        propose(inserted,movable,requestReplies,data)
        if(draft)store.events.closeStaffing(Number(draft))
        announce(inserted)
      }))
    },
    // Puts someone else in an activity that has not started. The other participants keep their places and replies.
    replaceParticipant(id,data) {
      const eventId=Number(data.get('eventId')),out=data.get('out'),into=data.get('in')
      return withPreview(propose=>reschedule(id,'event',()=>{
        const current=this.context(id)
        const event=store.events.active(eventId)
        if(!event||!current.rights.some(key=>key==='createEvent'||key==='fillEvent')||current.role!=='owner'&&current.team?.team_id!==event.team_id)
          return 'אין הרשאה להחליף משתתפים בפעילות הזאת.'
        if(event.start_at<=moment())return 'הפעילות כבר התחילה, ולכן המשתתפים שלה נעולים.'
        const people=store.events.answers(eventId)
        const leaving=people.find(person=>person.account_id===out)
        if(!leaving||people.some(person=>person.account_id===into))return 'רשימת המשתתפים השתנתה. יש לרענן את הדף.'
        const chosen=rankStaff(this,id,new URLSearchParams({team:event.team_id,start:event.start_at.slice(0,10),end:event.end_at.slice(0,10),
          fromTime:event.start_at.slice(11),toTime:event.end_at.slice(11)}))?.find(person=>person.id===into)
        if(!chosen)return 'יש לבחור מחליף מתוך הצוות.'
        if(chosen.reason&&!chosen.movable)return 'לא ניתן לשבץ את '+nameOf(into)+' עקב '+chosen.reason+'.'
        store.events.dropReply(eventId,out)
        store.events.dropParticipant(eventId,out)
        store.events.addParticipant(eventId,into)
        const ask=leaving.status!==null&&current.role!=='owner'
        if(ask)store.events.askParticipant(eventId,into)
        const {mandatory}=store.events.mandatory(eventId)||{}
        if(mandatory)store.events.saveMandatory(JSON.stringify(JSON.parse(mandatory).filter(key=>key!==out)),eventId)
        propose(event,chosen.movable?[into]:[],ask,data)
        const when=event.title+' · '+timesOf(event.start_at,event.end_at)
        store.notices.readUnreadEvent(out,eventId)
        if(leaving.status!=='declined')store.notices.alert(out,event.team_id,'הוסרת מהפעילות · '+when)
        store.notices.aboutEvent(into,eventId,'זימון · '+when)
      }))
    },
    cancelEvent(context,data) {
      const id=Number(data.get('eventId'))
      if(!Number.isSafeInteger(id)||!rights.read(context.accountId).includes('cancelEvent'))return 'אין הרשאה להסיר את הפעילות.'
      return reschedule(context.accountId,'event',()=>{
        const event=this.events({...context,role:context.role==='owner'?'owner':'manager'}).find(row=>row.id===id),at=moment()
        if(event?.end_at<=at)return 'הפעילות כבר הסתיימה והשעות שלה נשמרות בעומסים.'
        // The hours already worked stay in the workload, so an activity under way ends now instead of disappearing.
        if(event?.start_at<at){
          store.events.endAt(at,id)
          const message='הפעילות הסתיימה מוקדם · '+event.title+' · '+readableStamp(at)
          for(const {account_id} of store.events.attending(id))store.notices.aboutEvent(account_id,id,message)
          return
        }
        const result=store.events.cancel(id,context.role,context.team?.team_id??null)
        if(!result)return 'הפעילות כבר אינה מוצגת או שאינה שייכת לצוות שלך.'
        announce(result,true)
      })
    }
  }
}
