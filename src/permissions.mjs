export const groups=[
  ['בקשות יציאה',{approve:'אישור סופי של בקשות יציאה, בלי אישור נוסף',reject:'דחיית בקשות יציאה וביטול יציאה שאושרה'}],
  ['משימות ושיבוצים',{createTask:'יצירת משימות',editTask:'עריכת משימות',deleteTask:'מחיקת משימות',staff:'עדכון כמות עובדים ושיבוץ ידני',away:'סימון חייל כלא זמין בדחיפות, עד 3 ימים, בלי בקשת יציאה'}],
  ['פעילויות חד־פעמיות',{createEvent:'יצירת פעילות ושליחת זימונים',fillEvent:'בחירת משתתפים לפעילות שהתקבלה',cancelEvent:'ביטול פעילות'}],
  ['ניהול הצוות',{workload:'צפייה בעומסי הצוות',delegate:'האצלת סמכויות לסגן'}]
]
export const keys=groups.flatMap(([,items])=>Object.keys(items))
// Final approval belongs to the main manager until they hand it to a team manager.
const managerDefaults=keys.filter(key=>key!=='approve')
export function permissions(db){
  const lookup=db.prepare('SELECT rights FROM team_permissions WHERE account_id=? AND team_id=?')
  const manager=db.prepare("SELECT account_id FROM account_memberships WHERE team_id=? AND role='manager'")
  const deputy=db.prepare('SELECT account_id FROM team_deputies WHERE team_id=?')
  const save=db.prepare('INSERT INTO team_permissions VALUES (?,?,?) ON CONFLICT(account_id) DO UPDATE SET team_id=excluded.team_id,rights=excluded.rights')
  const stored=(id,team,defaults)=>JSON.parse(lookup.get(id,team)?.rights??JSON.stringify(defaults))
  function read(id){
    if(db.prepare('SELECT 1 FROM workspace_owner WHERE account_id=?').get(id))return keys
    const team=db.prepare('SELECT team_id FROM account_memberships WHERE account_id=?').get(id)?.team_id
    if(!team)return []
    const lead=manager.get(team)?.account_id
    if(lead===id)return stored(id,team,managerDefaults)
    if(!lead||deputy.get(team)?.account_id!==id)return []
    const allowed=read(lead)
    return stored(id,team,[]).filter(k=>k!=='delegate'&&allowed.includes(k))
  }
  function update(actor,data,one=null){
    const team=Number(data.get('team')),id=data.get('accountId'),role=data.get('target')
    const owner=db.prepare('SELECT 1 FROM workspace_owner WHERE account_id=?').get(actor)
    const lead=manager.get(team)?.account_id,second=deputy.get(team)?.account_id
    if(!id||!lead||!['manager','deputy'].includes(role)||id!==(role==='manager'?lead:second)||
      (!owner&&(role!=='deputy'||actor!==lead||!read(lead).includes('delegate'))))
      return 'אין הרשאה או שהמינוי השתנה. יש לפתוח מחדש את חלון ההרשאות.'
    // The main manager holds every right, also as the manager of a team.
    if(role==='manager'&&db.prepare('SELECT 1 FROM workspace_owner WHERE account_id=?').get(id))return 'למנהל הראשי יש תמיד את כל ההרשאות.'
    const allowed=role==='manager'?keys:read(lead).filter(k=>k!=='delegate')
    const selected=new Set(one?read(id):data.getAll('right'))
    if(one){
      if(!['0','1'].includes(data.get('enabled')))return 'בחירה לא תקינה.'
      if(data.get('enabled')==='1')selected.add(one)
      else selected.delete(one)
    }
    if([...selected].some(k=>!allowed.includes(k)))return 'ניתן להעניק רק סמכויות פעילות במסגרת שלך.'
    save.run(id,team,JSON.stringify([...selected]))
    if(role==='manager'&&second)save.run(second,team,JSON.stringify(read(second)))
  }
  return {read,update}
}
export const hasEvents=context=>context.rights.some(k=>['createEvent','fillEvent','cancelEvent'].includes(k))
// Who may connect an assistant: managers, and a deputy who was given something to manage.
export const isCommander=context=>context.role==='owner'||context.role==='manager'||Boolean(context.deputy)&&context.rights.length>0
