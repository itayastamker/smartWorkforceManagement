// Tasks: what has to be staffed, when, and by how many.
import { parseDateInput, parseTimeInput } from '../date-time-input.mjs'
import { defaultCeilingMinutes } from '../schedule.mjs'

export function taskRules({store,rights,reschedule,addCeilings}) {
  return {
    tasks(context,start='0001-01-01',end='9999-12-31') {
      return store.tasks.visibleTo(end,start,start+'T00:00',context.role,context.team?.team_id??null)
    },
    saveTask(id,context,data,editId=null) {
      if(!rights.read(id).includes(editId===null?'createTask':'editTask'))return 'אין הרשאה להוסיף או לערוך משימה.'
      const title=data.get('title')?.trim(),start=parseDateInput(data.get('start')),end=parseDateInput(data.get('end'))
      const fromTime=parseTimeInput(data.get('fromTime')),toTime=parseTimeInput(data.get('toTime')),team=Number(data.get('team'))
      const mode=data.get('mode')||'daily'
      const locked=editId!==null&&!rights.read(id).includes('staff')
      if(locked){
        const existing=this.tasks(context).find(t=>t.id===editId)
        if(!existing)return 'המשימה אינה זמינה.'
        data=new URLSearchParams(data)
        data.set('allPresent',existing.all_present?'1':'0')
        data.set('headcount',existing.headcount||1)
        data.set('durationMode',existing.max_shift_minutes?'preferred':'automatic')
        data.set('shiftHours',(existing.max_shift_minutes||0)/60)
        data.set('ceilingHours',(existing.ceiling_minutes||defaultCeilingMinutes)/60)
        data.delete('standby')
      }
      const allPresent=data.get('allPresent')==='1'
      const staffing=data.get('headcount')?.trim()||'1'
      const headcount=Number(staffing)
      if(!/^\d+$/.test(staffing)||headcount<1||headcount>20)return 'יש לבחור בין 1 ל־20 עובדים למשמרת.'
      const standby=!allPresent&&data.get('standby')==='1'
      const sleep=standby&&data.get('sleep')==='1'
      const follows=standby&&data.get('follows')?Number(data.get('follows')):null
      // A task that takes over from another one changes shifts together with it, so it has no length of its own.
      const durationMode=follows===null&&data.get('durationMode')||'automatic'
      const shiftHours=Number(data.get('shiftHours'))
      if(!['automatic','preferred'].includes(durationMode))return 'יש לבחור איך לקבוע את משך השיבוץ.'
      if(durationMode==='preferred'&&(!Number.isInteger(shiftHours*2)||shiftHours<1||shiftHours>8))
        return 'יש להזין משך מועדף בין שעה ל־8 שעות, בקפיצות של חצי שעה.'
      const capped=durationMode==='automatic'&&!allPresent
      const ceilingHours=Number(follows===null?data.get('ceilingHours')??defaultCeilingMinutes/60:defaultCeilingMinutes/60)
      if(capped&&(!Number.isInteger(ceilingHours*2)||ceilingHours<1||ceilingHours>8))
        return 'בשיבוץ אוטומטי חובה להזין תקרה בין שעה ל־8 שעות, בקפיצות של חצי שעה.'
      // An empty field goes back to the default limit. Without the fields the rotation keeps its limits.
      const limited=sleep&&follows!==null&&data.has('stretchHours')&&data.has('offHours')
      const stretch=['stretchHours','offHours'].map(name=>limited&&data.get(name).trim()?Number(data.get(name)):null)
      if(stretch.some(hours=>hours!==null&&(!Number.isInteger(hours*2)||hours<1||hours>24)))
        return 'יש להזין רצף בסבב וזמן חופש בין שעה ל־24 שעות, בקפיצות של חצי שעה.'
      if(!title||title.length>100||!start||!end||start>end||!fromTime||!toTime||!['daily','continuous'].includes(mode)||!Number.isSafeInteger(team))
        return 'יש להזין שם, צוות וטווח תאריכים ושעות תקין.'
      if(context.role!=='owner'&&team!==context.team?.team_id)return 'אפשר להוסיף משימה רק לצוות שלך.'
      const startAt=start+'T'+fromTime,endAt=end+'T'+toTime
      if(mode==='daily'&&fromTime>=toTime)return 'במשימה שחוזרת בכל יום, שעת הסיום צריכה להיות אחרי שעת ההתחלה. למשימה שחוצה חצות, בחרו ״טווח רציף״.'
      if(mode==='continuous'&&startAt>=endAt)return 'תאריך ושעת הסיום צריכים להיות אחרי תאריך ושעת ההתחלה.'
      const windowHours=(Date.parse((mode==='daily'?start+'T'+toTime:endAt)+'Z')-Date.parse(startAt+'Z'))/3600000
      if(allPresent&&(windowHours>8||mode==='continuous'&&start!==end))return 'השתתפות כל הצוות אפשרית בחלון של עד 8 שעות בתוך אותו יום, או בחלון כזה שחוזר מדי יום.'
      if(Date.parse(end)-Date.parse(start)>365*86400000)return 'אפשר לשבץ משימה בטווח של עד 366 ימים.'
      if(follows!==null){
        const others=this.tasks({role:'owner'}).filter(task=>task.id!==editId&&task.team_id===team)
        const before=others.find(task=>task.id===follows)
        if(!before||before.all_present)return 'יש לבחור משימה קודמת מאותו צוות.'
        const taken=others.find(task=>task.follows_task_id===follows)
        if(taken)return `אחרי ״${before.title}״ כבר עוברים אל ״${taken.title}״. אפשר לבחור את המשימה האחרונה בסבב.`
        for(let task=before;task;task=others.find(other=>other.id===task.follows_task_id))
          if(editId!==null&&task.follows_task_id===editId)return 'הסדר שנבחר חוזר לאותה משימה. יש לבחור משימה קודמת אחרת.'
      }
      return reschedule(id,'task',()=>{
        // Existing task rows keep the daily envelope; continuous tasks have exact endpoints in their own table.
        const times=mode==='daily'?[fromTime,toTime]:['00:00','24:00']
        const task=editId===null?store.tasks.create(title,start,end,...times,id,team):
          store.tasks.update(team,title,start,end,...times,editId,context.role,context.team?.team_id??null,team)
        if(!task)return 'המשימה או הצוות אינם זמינים לעריכה.'
        if(mode==='continuous')store.tasks.saveInterval(task.id,startAt,endAt)
        else if(editId!==null)store.tasks.clearInterval(task.id)
        if(locked)return
        store.tasks.saveHeadcount(task.id,headcount)
        if(durationMode==='preferred')store.tasks.saveShiftLength(task.id,shiftHours*60)
        else if(editId!==null)store.tasks.clearShiftLength(task.id)
        if(capped)store.tasks.saveCeiling(task.id,ceilingHours*60)
        else if(editId!==null)store.tasks.clearCeiling(task.id)
        if(standby)store.tasks.saveStandby(task.id,follows)
        else if(editId!==null)store.tasks.clearStandby(task.id)
        if(sleep)store.tasks.allowSleep(task.id)
        else if(editId!==null)store.tasks.forbidSleep(task.id)
        if(limited){
          const tasks=this.tasks({role:'owner'})
          let first=tasks.find(item=>item.id===task.id)
          while(first.follows_task_id)first=tasks.find(item=>item.id===first.follows_task_id)
          store.tasks.saveStretch(first.id,...stretch.map(hours=>hours===null?null:hours*60))
        }
        if(allPresent)store.tasks.requireEveryone(task.id)
        else if(editId!==null)store.tasks.releaseEveryone(task.id)
        if(allPresent)store.shifts.unpinTask(task.id)
        if(allPresent)store.tasks.detachFollowers(task.id)
      })
    },
    createTask(id,context,data) {
      return this.saveTask(id,context,data)
    },
    editTask(id,context,data) {
      const taskId=Number(data.get('taskId'))
      if(!Number.isSafeInteger(taskId)||taskId<1)return 'יש לבחור משימה לעריכה.'
      return this.saveTask(id,context,data,taskId)
    },
    setTaskStaffing(context,data) {
      const id=Number(data.get('taskId')), staffing=data.get('headcount')?.trim()||''
      const headcount=Number(staffing)
      if(!Number.isSafeInteger(id)||!rights.read(context.accountId).includes('staff'))return 'אין הרשאה לעדכן את המשימה.'
      if(!/^\d+$/.test(staffing)||headcount<1||headcount>20)return 'יש לבחור בין 1 ל־20 עובדים למשמרת.'
      return reschedule(context.accountId,'staffing',()=>{
        const result=store.tasks.changeHeadcount(headcount,id,context.role,context.team?.team_id??null)
        if(!result.changes)return 'יש לבחור משימה פעילה של הצוות שלך, בטווח של עד 366 ימים.'
        addCeilings()
      })
    },
    cancelTask(context,data) {
      const id=Number(data.get('taskId'))
      if(!Number.isSafeInteger(id)||!rights.read(context.accountId).includes('deleteTask'))return 'אין הרשאה להסיר את המשימה.'
      return reschedule(context.accountId,'task',()=>{
        const result=store.tasks.cancel(id,context.role,context.team?.team_id??null)
        if(!result.changes)return 'המשימה כבר אינה פעילה או שאינה שייכת לצוות שלך.'
      })
    }
  }
}
