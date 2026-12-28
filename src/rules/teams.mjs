// Teams: who manages them, who belongs to them, and which rights a manager or a deputy has.
import { localNow } from '../saved-shifts.mjs'
import { teamOrder } from '../words.mjs'

export function teamRules({store,reschedule,isOwner,notify,rights,atomic,ownerLeads}) {
  // The main manager stops managing the team directly, and does not become one of its employees.
  function stepDown(id,team) {
    store.teams.clearPermissions(team)
    store.teams.leave(id)
  }
  return {
    // When each person came to the team they are in now, in local time.
    joinedTeams:()=>new Map(store.teams.lastJoined().map(row=>[row.account_id,{team:row.to_team,at:localNow(Date.parse(row.at.replace(' ','T')+'Z'))}])),
    appointManager(actor,data){
      const team=Number(data.get('team')),id=data.get('accountId')
      return reschedule(actor,'roster',()=>{
        if(!isOwner(actor)||!store.teams.active(team)||id===null)return 'אין הרשאה למנות מנהל.'
        const prior=store.teams.managerOf(team)?.account_id||''
        if(prior!==data.get('previousManager'))return 'מנהל המסגרת השתנה. יש לרענן את הדף.'
        if(prior===id)return
        const member=id&&store.teams.membership(id),self=id===actor
        if(self&&member)return 'אפשר לנהל ישירות צוות אחד. בטלו קודם את הניהול הישיר של הצוות הנוכחי.'
        if(id&&!self&&(member?member.team_id!==team||member.role!=='employee':
          !store.people.mayManage(id)||store.people.removal(id)))
          return 'יש לבחור אדם מתוך המסגרת או חשבון ללא שיוך.'
        if(isOwner(prior))stepDown(prior,team)
        else if(prior){
          store.teams.makeEmployee(prior)
          store.teams.logMembership(prior,actor,team,team,'manager','employee')
        }
        if(id){
          if(member)store.teams.makeManager(id)
          else store.teams.addManager(id,team)
          store.teams.logMembership(id,actor,member?team:null,team,member?'employee':null,'manager')
          const moved=store.requests.passOn(id)
          for(const r of moved){
            store.requests.log(r.id,actor,'final')
            notify([id],actor,r.id,'בקשת היציאה שלך הועברה למנהל הראשי בעקבות המינוי.')
          }
        }
      })
    },
    canDeputyApprove(id){return this.context(id).role==='employee'&&rights.read(id).includes('approve')},
    setPermissions(actor,data){return atomic(()=>rights.update(actor,data))},
    setDeputyApproval(actor,data){
      const fields=new URLSearchParams(data)
      fields.set('target','deputy')
      return atomic(()=>rights.update(actor,fields,'approve'))
    },
    appointDeputy(actor,data){
      const team=Number(data.get('team')),id=data.get('accountId')
      return atomic(()=>{
        if(!isOwner(actor)||!store.teams.active(team)||id===null)return 'אין הרשאה למינוי סגן.'
        if(!id){store.teams.removeDeputy(team);return}
        const member=store.teams.membership(id)
        if(member?.team_id!==team||member.role!=='employee')return 'יש לבחור עובד מהצוות.'
        store.teams.setDeputy(team,id)
      })
    },
    canApprove(id){return this.context(id).role==='manager'&&rights.read(id).includes('approve')},
    setApproval(actor,data){
      const fields=new URLSearchParams(data)
      fields.set('target','manager')
      return atomic(()=>rights.update(actor,fields,'approve'))
    },
    // Teams that main managers manage directly. The roster lists only people who can be assigned.
    ownerLed:()=>store.teams.ledByOwner(),
    teams:()=>store.teams.all().sort((a,b)=>teamOrder(a.name,b.name)),
    archivedTeams:()=>store.teams.archived(),
    membershipHistory(id) {
      return store.teams.historyOf(id)
    },
    createTeam(data,actor=null) {
      const name=data.get('name')?.trim(),lead=data.get('lead')==='1'
      if(!name||name.length>80)return 'יש להזין שם צוות עד 80 תווים.'
      return atomic(()=>{
        if(lead&&!isOwner(actor))return 'רק המנהל הראשי יכול לפתוח צוות בניהולו.'
        if(lead&&store.teams.membership(actor))return 'כבר יש צוות בניהולך הישיר.'
        const team=store.teams.create(name)
        if(!team)return 'כבר קיים צוות בשם זה.'
        if(!lead)return
        store.teams.addManager(actor,team.id)
        store.teams.logMembership(actor,actor,null,team.id,null,'manager')
      })
    },
    renameTeam(data) {
      const id=Number(data.get('teamId')),name=data.get('name')?.trim()
      if(!Number.isSafeInteger(id)||!name||name.length>80)return 'יש להזין שם צוות עד 80 תווים.'
      const result=store.teams.rename(name,id,name,id)
      if(!result.changes)return 'הצוות לא נמצא או שהשם כבר בשימוש.'
    },
    archiveTeam(actor,data) {
      const team=Number(data.get('teamId'))
      if(!isOwner(actor)||!Number.isSafeInteger(team))return 'אין הרשאה למחוק את הצוות.'
      return reschedule(actor,'team',()=>{
        const alone=!store.teams.hasOthers(team,actor)
        if(alone&&ownerLeads(team))stepDown(actor,team)
        const result=store.teams.archive(actor,team)
        if(!result.changes)return 'הצוות אינו זמין למחיקה. אם עדיין יש בו אנשים, יש להעביר אותם תחילה.'
      })
    },
    restoreTeam(actor,data) {
      const team=Number(data.get('teamId'))
      if(!isOwner(actor)||!Number.isSafeInteger(team))return 'אין הרשאה לשחזר את הצוות.'
      return reschedule(actor,'team',()=>{
        if(!store.teams.restore(team).changes)return 'הצוות לא נמצא בארכיון.'
      })
    },
    changeMembership(actor,data,transfer=false) {
      const id=data.get('accountId'),team=Number(data.get('team')),role=data.get('role')
      if(!isOwner(actor)||isOwner(id)||store.people.removal(id))return 'אין הרשאה לשנות את השיוך של החשבון הזה.'
      if(!Number.isSafeInteger(team)||!['employee','manager'].includes(role))return 'יש לבחור צוות ותפקיד תקינים.'
      return reschedule(actor,'roster',()=>{
        if(!store.teams.active(team)||!store.people.exists(id))return 'הצוות או החשבון לא נמצאו.'
        const current=store.teams.membership(id),lead=store.teams.managerOf(team)
        if(transfer&&(!current||String(current.team_id)!==data.get('previousTeam')||current.role!==data.get('previousRole')))return 'השיוך השתנה. פתחו את הפרופיל מחדש לפני השמירה.'
        if(!transfer&&current)return 'החשבון כבר משויך. אפשר לשנות את השיוך מתוך הפרופיל.'
        if(current?.team_id===team&&current.role===role)return
        if(role==='manager'&&lead&&lead.account_id!==id)return 'כבר קיים מנהל בצוות היעד. כדי למנות מנהל אחר, עדכנו קודם את התפקיד של המנהל הקיים.'
        store.teams.move(id,team,role)
        store.teams.logMembership(id,actor,current?.team_id??null,team,current?.role??null,role)
        if(current&&(current.team_id!==team||current.role==='employee'&&role==='manager')){
          const stage=role==='manager'?'final':'review'
          const moved=store.requests.moveOpen(team,stage,id)
          for(const request of moved){
            store.requests.log(request.id,actor,stage==='final'?'final':'reassigned')
            if(stage==='final')notify([id],actor,request.id,'בקשת היעדרות פתוחה הועברה להחלטה של המנהל הראשי לאחר שינוי התפקיד.')
            else notify([id,store.teams.managerOf(team)?.account_id],actor,request.id,'בקשת היעדרות פתוחה הועברה לבדיקה ראשונית בצוות החדש.')
          }
        }
      })
    }
  }
}
