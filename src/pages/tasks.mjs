import { dateSpan, teamTone, timeSpan } from '../workspace-ui.mjs'
import { escapeHtml as esc } from '../workspace-layout.mjs'
import { defaultCeilingMinutes, defaultOffMinutes, defaultStretchMinutes } from '../schedule.mjs'
import { lastResortHours } from '../duty-settings.mjs'
import { dateTimeFields } from './format.mjs'

// The tasks of a team and the form of one task.
export function taskPages({workspace}) {
  // A long list of several teams opens as one line for each team.
  const foldTasksFrom=9

  function renderTasks(tasks,rights,confirmId) {
    const teams=[...Map.groupBy(tasks,task=>task.team_id)].sort(([a],[b])=>a-b)
    if(tasks.length<foldTasksFrom||teams.length<2)return renderTaskRows(tasks,rights,confirmId)
    return teams.map(([id,own])=>`<details class="panel task-team ${teamTone(id)}"${own.some(task=>String(task.id)===confirmId)?' open':''}>
    <summary><span class="task-team-head"><strong>${esc(own[0].team_name)}</strong><small>${own.length===1?'משימה אחת':`${own.length} משימות`}: ${own.slice(0,6).map(task=>esc(task.title)).join(', ')}${own.length>6?` ועוד ${own.length-6}`:''}</small></span></summary>${renderTaskRows(own,rights,confirmId)}</details>`).join('')
  }

  function renderTaskRows(tasks,rights,confirmId) {
    return tasks.map(task=>{
      const timing=task.start_at?`טווח רציף · ${timeSpan(task.start_at,task.end_at)}`:
        `בכל יום · ${dateSpan(task.start_date,task.end_date)} · <bdi dir="ltr">${esc(task.start_time)}–${esc(task.end_time)}</bdi>`
      const confirmation=rights.includes('deleteTask')&&confirmId===String(task.id)?`<section class="task-delete-confirm" aria-labelledby="delete-title-${task.id}">
      <strong id="delete-title-${task.id}">למחוק את ״${esc(task.title)}״?</strong><p>המשימה תוסר מלוח הצוות ומרשימת המשימות הפעילות.</p>
      <form method="post" action="/tasks/cancel"><input type="hidden" name="taskId" value="${task.id}"><button class="danger">אישור מחיקה</button><a class="btn" href="/tasks#task-${task.id}">ביטול</a></form></section>`:''
      const remove=rights.includes('deleteTask')&&!confirmation?`<form method="get" action="/tasks#task-${task.id}"><button class="danger" name="confirm" value="${task.id}">מחיקת משימה</button></form>`:''
      const staffing=rights.includes('staff')&&!confirmation&&!task.all_present?`<details><summary>${task.headcount?'עדכון כמות עובדים':'הפעלת שיבוץ אוטומטי'}</summary>
      <form method="post" action="/tasks/staffing"><input type="hidden" name="taskId" value="${task.id}"><label>עובדים נדרשים למשמרת
      <input name="headcount" type="number" min="1" max="20" value="${task.headcount||1}" required></label><button>שמירת שיבוץ</button></form></details>`:''
      return `<article id="task-${task.id}" class="panel task-card task-record"><div class="record-main"><h2>${esc(task.title)}</h2><p><span class="team-chip ${teamTone(task.team_id)}">${esc(task.team_name)}</span> ${timing}</p>
      <p class="record-note">${task.all_present?'השתתפות כל הנוכחים בצוות':task.headcount?`${task.headcount===1?'עובד אחד':`${task.headcount} עובדים`} בו־זמנית${task.sleep?' · כוננות עם שינה':task.standby?' · כוננות':''} · ${task.follows_task_id?`עוברים אליה ישר מ״${esc(task.follows_title)}״`:task.max_shift_minutes?`משך מועדף: ${task.max_shift_minutes/60} שעות`:`משך משמרת אוטומטי, עד ${(task.ceiling_minutes||defaultCeilingMinutes)/60} שעות לאדם`}`:'שיבוץ טרם הופעל'}</p></div>
      <div class="record-actions">${rights.includes('editTask')&&!confirmation?`<a class="btn" href="/tasks?edit=${task.id}#task-editor">עריכת משימה</a>`:''}${staffing}${remove}</div>${confirmation}</article>`
    }).join('')||'<p class="panel empty">אין משימות בתצוגה.</p>'
  }

  function renderTaskPage(context,params) {
      const editable=context.rights.includes(params?.has('edit')?'editTask':'createTask')
      const teams=context.role==='owner'?workspace.teams():context.team?[{id:context.team.team_id,name:context.team.team_name}]:[]
      const tasks=workspace.tasks(context)
      const editId=params?.get('edit'),task=editable&&tasks.find(row=>String(row.id)===editId)
      // The limits of a rotation are kept with its first task.
      let first=task
      while(first?.follows_task_id)first=tasks.find(row=>row.id===first.follows_task_id)
      const fields=task&&!params.has('title')?new URLSearchParams({title:task.title,team:task.team_id,mode:task.start_at?'continuous':'daily',
        start:task.start_date,end:task.end_date,fromTime:task.start_at?.slice(11)||task.start_time,toTime:task.end_at?.slice(11)||task.end_time,
        headcount:task.headcount||1,allPresent:task.all_present?'1':'',durationMode:task.max_shift_minutes?'preferred':'automatic',shiftHours:task.max_shift_minutes?task.max_shift_minutes/60:'',
        ceilingHours:(task.ceiling_minutes||defaultCeilingMinutes)/60,
        standby:task.standby?'1':'',sleep:task.sleep?'1':'',follows:task.follows_task_id||'',stretchHours:first.stretch_minutes?first.stretch_minutes/60:'',offHours:first.off_minutes?first.off_minutes/60:''}):params
      const field=name=>esc(fields?.get(name)||'')
      const options=teams.map(team=>`<option value="${team.id}"${String(team.id)===fields?.get('team')?' selected':''}>${esc(team.name)}</option>`).join('')
      // Each task has one task after it, so a task that already has one is not offered.
      const previousTasks=tasks.filter(item=>!item.all_present&&item.id!==task?.id&&!tasks.some(other=>other.id!==task?.id&&other.follows_task_id===item.id))
      const closeUrl=task?`/tasks#task-${task.id}`:'/tasks'
      const form=editable&&teams.length&&(task||!editId&&(params?.has('new')||params?.has('title')))?`<dialog open class="panel task-editor-dialog" id="task-editor" aria-labelledby="task-editor-title">
      <div class="task-editor-heading"><h2 id="task-editor-title" tabindex="-1" autofocus>${task?'עריכת משימה':'משימה חדשה'}</h2>
      <a class="task-editor-close" href="${closeUrl}" aria-label="${task?'סגירת עריכת משימה':'סגירת יצירת משימה'}">×</a></div>
      <form class="task-create-form" method="post" action="${task?'/tasks/edit':'/tasks'}">
      ${task?`<input type="hidden" name="taskId" value="${task.id}">`:''}
      <fieldset class="task-form-section"><legend>פרטי המשימה</legend><div class="task-form-grid">
        <label>שם משימה<input name="title" maxlength="100" value="${field('title')}" required></label><label>צוות<select name="team">${options}</select></label>
      </div></fieldset>
      <fieldset class="task-form-section"><legend>מתי</legend>
        <label>כיסוי לאורך התקופה<select name="mode"><option value="continuous">רציף מתאריך ושעת ההתחלה עד הסיום</option><option value="daily"${fields?.get('mode')==='daily'?' selected':''}>אותן שעות בכל יום בטווח</option></select></label>
        <div class="task-dates">${dateTimeFields(fields)}</div>
      </fieldset>
      <fieldset class="task-form-section task-attendance"${task&&!context.rights.includes('staff')?' disabled':''}><legend>כמה אנשים ולכמה זמן</legend>
        <p class="muted task-attendance-note">כל חברי הצוות ללא היעדרות מאושרת נדרשים להשתתף. חלון ההשתתפות יכול להימשך עד 8 שעות באותו יום. חפיפה או מנוחה חסרה יוצגו כחוסר בשיבוץ.</p>
        <div class="task-attendance-standard">
        <label>עובדים בו־זמנית<input name="headcount" type="number" min="1" max="20" value="${field('headcount')||1}" required><small>בכל רגע שבו המשימה פעילה.</small></label>
        <div class="task-duration-choice"><label>משך משמרת<select name="durationMode">
          <option value="preferred">הזנת שעות למשמרת</option>
          <option value="automatic"${fields?.get('durationMode')==='automatic'?' selected':''}>אוטומטי לפי זמינות ואילוצים</option>
        </select></label>
        <label class="task-duration-hours">שעות למשמרת<input name="shiftHours" type="number" min="1" max="8" step="0.5" value="${field('shiftHours')}" placeholder="למשל 4"><small>המשמרת האחרונה עשויה להיות קצרה יותר.</small></label>
        <label class="task-duration-ceiling">תקרת שעות לאדם במשמרת<input name="ceilingHours" type="number" min="1" max="8" step="0.5" value="${fields?.has('ceilingHours')?field('ceilingHours'):defaultCeilingMinutes/60}" required><small>בין משמרות יש לפחות 8 שעות מנוחה.</small></label></div>
        <p class="muted task-joined-note">שעות ההחלפה נקבעות לפי המשימה הראשונה בסבב.</p></div>
        <div class="task-special"><h3>מקרים מיוחדים <small>לא חובה</small></h3>
        <label class="task-attendance-option"><input type="checkbox" name="standby" value="1"${fields?.get('standby')==='1'?' checked':''}><span>משימת כוננות<small>העובדים זמינים לקריאה. אפשר לחבר אותה למשימה אחרת.</small></span></label>
        <label class="task-attendance-option"><input type="checkbox" name="allPresent" value="1"${fields?.get('allPresent')==='1'?' checked':''}><span>השתתפות חובה לכל הצוות<small>כל הנוכחים משתתפים, עד 8 שעות באותו יום.</small></span></label>
        <div class="task-standby"><label class="task-attendance-option task-standby-sleep"><input type="checkbox" name="sleep" value="1"${fields?.get('sleep')==='1'?' checked':''}><span>אפשר לישון במשימה<small>זו עדיין משימה: השעות נספרות ברצף ובעומסים, בצבע נפרד.</small></span></label>
        <label class="task-standby-order">עוברים אליה ישר מהמשימה<select name="follows"><option value="">בלי מעבר ישיר</option>${previousTasks.map(item=>
            `<option value="${item.id}" data-team="${item.team_id}"${String(item.id)===fields?.get('follows')?' selected':''}>${esc(item.title)}${teams.length>1?' · '+esc(item.team_name):''}</option>`).join('')}</select>
        <small>מי שמסיים שם ממשיך ישר לכאן. אם חסרים אנשים, מצטרפים עובדים פנויים.</small></label>
        <label class="task-standby-limit">הכי הרבה שעות ברצף בכל הסבב<input name="stretchHours" type="number" min="1" max="24" step="0.5" value="${field('stretchHours')}" placeholder="${defaultStretchMinutes/60}"><small>כולל כוננות. בלי הזנה: ${defaultStretchMinutes/60} שעות. ${lastResortHours>defaultStretchMinutes/60?`עוברים את זה רק במקום חוסר, ועד ${lastResortHours} שעות. אם זה לא מספיק, המקום נשאר פתוח.`:'לא עוברים את זה גם אם נשאר חוסר.'}</small></label>
        <label class="task-standby-limit">הכי מעט שעות חופש אחרי הרצף<input name="offHours" type="number" min="1" max="24" step="0.5" value="${field('offHours')}" placeholder="${defaultOffMinutes/60}"><small>בלי הזנה: לפחות ${defaultOffMinutes/60} שעות, ויותר כשיש מספיק אנשים.</small></label></div>
      </div></fieldset>
      <output class="task-demand-summary" aria-live="polite">הזינו תאריכים ושעות כדי לראות את משך הכיסוי ואת סך שעות העבודה הנדרשות.</output>
      <div class="dialog-actions"><button class="primary">${task?'שמירת שינויים':'יצירה ושיבוץ אוטומטי'}</button><a class="btn" href="${closeUrl}">ביטול</a></div></form></dialog>`:''
      const toolbar=context.rights.includes('createTask')&&teams.length?`<div class="task-list-toolbar"><a class="btn primary" href="/tasks?new=1#task-editor">יצירת משימה חדשה</a></div>`:''
      return toolbar+(editId&&!task?'<p>המשימה אינה זמינה לעריכה.</p>':'')+form+`<div class="task-list">${renderTasks(tasks,context.rights,params?.get('confirm'))}</div>`
  }

  return {renderTaskPage}
}
