import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { openAccountDatabase } from '../src/account-db.mjs'

async function fixture(t){
  const directory=await mkdtemp(join(tmpdir(),'workforce-http-'))
  const database=join(directory,'test.sqlite')
  const server=spawn(process.execPath,['src/account-server.mjs'],{
    env:{...process.env,ACCOUNT_DB:database,ACCOUNT_PORT:'0'},
    stdio:['ignore','pipe','inherit']
  })
  const exited=once(server,'exit')
  t.after(async()=>{
    server.kill()
    await exited
    await rm(directory,{recursive:true,force:true})
  })
  const lines=createInterface({input:server.stdout})
  const [line]=await once(lines,'line',{signal:AbortSignal.timeout(30000)})
  const origin=new URL(line.split(' ').at(-1)).origin
  lines.close()
  const request=(path,cookie,fields)=>fetch(origin+path,{
    redirect:'manual',
    headers:{origin,cookie},
    ...(fields?{method:'POST',body:new URLSearchParams(fields)}:{})
  })
  async function register(firstName){
    const response=await request('/register','',{
      firstName,lastName:'Synthetic',email:firstName+'@example.test',password:'synthetic-test-password'
    })
    assert.equal(response.status,303)
    return response.headers.get('set-cookie').split(';')[0]
  }
  return {request,register,database,origin}
}

test('the directory links to profiles and only the owner can transfer a member in place', {timeout: 60000}, async t=>{
  const {request,register,database,origin}=await fixture(t)
  const ownerCookie=await register('Owner')
  const workerCookie=await register('Worker')
  const managerCookie=await register('Manager')
  const db=openAccountDatabase(database)
  let worker
  try{
    worker=db.prepare('SELECT id FROM accounts WHERE email=?').get('worker@example.test').id
    db.exec(`INSERT INTO workspace_owner SELECT 1,id FROM accounts WHERE email='owner@example.test';
      INSERT INTO account_teams VALUES (1,'Source'),(2,'Destination');`)
    db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(worker)
    db.exec("INSERT INTO account_memberships SELECT id,2,'manager' FROM accounts WHERE email='manager@example.test'")
  }finally{db.close()}
  const directoryPage=await (await request('/people?openTeam=1',ownerCookie)).text()
  assert.ok(directoryPage.includes(`href="/profile?id=${worker}"`))
  assert.match(directoryPage,/העברה למסגרת אחרת/)
  assert.match(directoryPage,/<header>.*class="workspace-account-switch"/)
  assert.doesNotMatch(directoryPage,/id="account-preview"/)
  assert.ok(directoryPage.includes(`<option value="${worker}">Worker Synthetic`))
  const profile=await request('/profile?id='+worker,ownerCookie)
  assert.equal(profile.status,200)
  assert.match(await profile.text(),/Worker Synthetic/)
  const transfer={accountId:worker,previousTeam:'1',previousRole:'employee',team:'2'}
  assert.equal((await request('/people/transfer-inline',workerCookie,transfer)).status,403)
  const moved=await request('/people/transfer-inline',ownerCookie,transfer)
  assert.equal(moved.status,303)
  assert.equal(moved.headers.get('location'),'/people?openTeam=2#team-2')
  const destination=await (await request(moved.headers.get('location'),ownerCookie)).text()
  assert.match(destination,/id="team-2" class="[^"]*is-open"/)
  assert.match(await (await request('/people',workerCookie)).text(),/Destination/)
  assert.equal((await request('/people/transfer-inline',ownerCookie,transfer)).status,400)
  assert.equal((await request('/people/preview',workerCookie,{accountId:worker})).status,403)
  const preview=await request('/people/preview',ownerCookie,{accountId:worker})
  assert.equal(preview.status,303)
  const previewMarker=preview.headers.get('set-cookie').split(';')[0]
  const previewSession=ownerCookie+'; '+previewMarker
  const previewPage=await (await request('/people',previewSession)).text()
  assert.match(previewPage,/Worker Synthetic · בדיקה/)
  assert.match(previewPage,/Destination/)
  assert.doesNotMatch(previewPage,/Source|ניהול צוותים ושיוכים/)
  assert.equal((await request('/people/teams',previewSession,{name:'Unexpected'})).status,403)
  assert.doesNotMatch(await (await request('/people',workerCookie+'; '+previewMarker)).text(),/workspace-account-switch/)
  assert.equal((await request('/requests',previewSession,{
    start:'2090-04-05',end:'2090-04-05',reason:'Synthetic leave from switcher'
  })).status,303)
  assert.match(await (await request('/requests',workerCookie)).text(),/Synthetic leave from switcher/)
  const leavePreview=await request('/people/preview',previewSession,{})
  assert.equal(leavePreview.status,303)
  assert.match(leavePreview.headers.get('set-cookie'),/Max-Age=0/)
  const task=await request('/tasks',ownerCookie,{title:'Synthetic office coverage',team:'2',mode:'daily',
    start:'2090-04-05',end:'2090-04-05',fromTime:'08:00',toTime:'16:00',headcount:'2',durationMode:'preferred',shiftHours:'8'})
  assert.equal(task.status,303)
  const calendar='/calendar?mode=day&date=2090-04-05'
  assert.equal(task.headers.get('location'),calendar+'&scope=team-2')
  const teamSchedule=await (await request(calendar,ownerCookie)).text()
  assert.match(teamSchedule,/Synthetic office coverage/)
  assert.match(teamSchedule,/חסרים לשיבוץ: 1/)
  // A manager can ask why a place is open. An employee does not see the question.
  assert.match(teamSchedule,/why=2">למה, ומה יסגור את זה/)
  const reasons=await (await request(calendar+'&why=2',ownerCookie)).text()
  assert.match(reasons,/המקום הפנוי הראשון הוא ב״Synthetic office coverage״/)
  assert.match(reasons,/עובד אחד נוסף<\/a> בצוות · <strong>סוגר את כל החוסרים/)
  assert.doesNotMatch(await (await request(calendar+'&why=2',workerCookie)).text(),/gap-advice/)
  const [,staffLink]=teamSchedule.match(/class="workspace-shift-link" href="([^"]+#shift-editor)"/)
  assert.doesNotMatch(teamSchedule,/עריכת משימה|השלמת כוח אדם|עריכת כוח אדם/)
  assert.doesNotMatch(await (await request(calendar,workerCookie)).text(),/השלמת כוח אדם|עריכת כוח אדם/)
  const editorUrl=new URL(staffLink.replaceAll('&amp;','&'),origin)
  const shiftDetails=await (await request(editorUrl.pathname+editorUrl.search,ownerCookie)).text()
  assert.match(shiftDetails,/<dialog open class="panel shift-dialog"/)
  assert.match(shiftDetails,/<summary>השלמת כוח אדם<\/summary>/)
  assert.match(shiftDetails,/בחירת עובדים למשבצת/)
  assert.doesNotMatch(await (await request(editorUrl.pathname+editorUrl.search,workerCookie)).text(),/בחירת עובדים למשבצת/)
  const selection=Object.fromEntries(editorUrl.searchParams)
  assert.equal((await request('/calendar/staffing',workerCookie,selection)).status,400)
  assert.equal((await request('/calendar/staffing',ownerCookie,{...selection,person:'not-in-team'})).status,400)
  assert.equal((await request('/calendar/staffing',ownerCookie,selection)).status,303)
  assert.match(await (await request(calendar,ownerCookie)).text(),/חסרים לשיבוץ: 2/)
  const loadUrl='/workload?mode=day&date=2090-04-05&scope=team-2'
  const emptyReport=await (await request(loadUrl,ownerCookie)).text()
  assert.match(emptyReport,/אין שיבוצים בתקופה שנבחרה/)
  assert.match(emptyReport,/איוש משמרות<\/dt><dd><bdi dir="ltr">0 \/ 2/)
  assert.equal((await request('/calendar/staffing',ownerCookie,{...selection,person:worker})).status,303)
  const workload=await (await request(loadUrl,ownerCookie)).text()
  assert.match(workload,/יום לתצוגה/)
  assert.match(workload,/Worker Synthetic<\/th>\s*<td class="wl-bars"><span class="workload-track"[^\n]*\s*<td><bdi>8<\/bdi><\/td>/)
  assert.match(workload,/איוש משמרות<\/dt><dd><bdi dir="ltr">1 \/ 2/)
  assert.match(workload,/מקומות פנויים בתקופה<\/dt><dd><a href="\/calendar\?mode=day&amp;date=2090-04-05&amp;scope=team-2"><bdi dir="ltr">1</)
  assert.match(workload,/ממוצע לאדם<\/small>[^\n]*שעות/)
  assert.doesNotMatch(workload,/שעות משובצות|ממוצע לאדם ששובץ/)
  assert.equal((await request('/calendar/staffing',ownerCookie,{...selection,reset:'1'})).status,303)
  assert.match(await (await request(calendar+'&scope=personal',workerCookie)).text(),/Synthetic office coverage/)
  const defaultTask=await request('/tasks',ownerCookie,{title:'Default staffing',team:'2',mode:'daily',
    start:'2090-04-06',end:'2090-04-06',fromTime:'08:00',toTime:'12:00'})
  assert.equal(defaultTask.status,303)
  assert.match(await (await request('/calendar?mode=day&date=2090-04-06&scope=personal',workerCookie)).text(),/Default staffing/)
  const editPage=await (await request('/tasks?edit=1',ownerCookie)).text()
  assert.match(editPage,/action="\/tasks\/edit"/)
  assert.match(editPage,/value="Synthetic office coverage"/)
  const edits={taskId:1,title:'Updated office coverage',team:2,mode:'continuous',
    start:'2090-04-05',end:'2090-04-05',fromTime:'09:00',toTime:'11:00',headcount:1}
  assert.equal((await request('/tasks/edit',workerCookie,edits)).status,400)
  assert.equal((await request('/tasks/edit',ownerCookie,{...edits,toTime:'08:00'})).status,400)
  assert.equal((await request('/tasks/edit',ownerCookie,edits)).status,303)
  const revised=await (await request(calendar,ownerCookie)).text()
  assert.match(revised,/09:00–11:00.*Updated office coverage/)
  assert.doesNotMatch(revised,/Synthetic office coverage|חסרים לשיבוץ/)
  assert.equal((await request('/people/transfer-inline',ownerCookie,{...transfer,previousTeam:2,team:1})).status,303)
  assert.match(await (await request(loadUrl,ownerCookie)).text(),/Manager Synthetic<\/th>[^]*?<td><bdi>2<\/bdi><\/td>/)
  assert.equal((await request('/tasks/edit',ownerCookie,{...edits,team:1})).status,303)
  assert.match(await (await request(loadUrl.replace('team-2','team-1'),ownerCookie)).text(),/Worker Synthetic<\/th>[^]*?<td><bdi>2<\/bdi><\/td>/)
  await register('Replacement')
  const seed=openAccountDatabase(database)
  try{
    seed.exec("INSERT INTO account_memberships SELECT id,1,'employee' FROM accounts WHERE email='replacement@example.test'")
  }finally{seed.close()}
  const manual={staff:1,date:'2090-04-05',starts:Date.parse('2090-04-05T09:00Z'),stops:Date.parse('2090-04-05T11:00Z'),person:worker}
  assert.equal((await request('/calendar/staffing',ownerCookie,manual)).status,303)
  assert.equal((await request('/people/transfer-inline',ownerCookie,transfer)).status,303)
  const afterTransfer=await (await request(calendar,ownerCookie)).text()
  assert.match(afterTransfer,/Updated office coverage.*Replacement Synthetic/)
  const teamTable=async id=>(await (await request('/workload?mode=day&date=2090-04-05&open='+id,ownerCookie)).text()).split('aria-label="פירוט שעות')[1]?.split('</table>')[0]
  assert.match(await teamTable(1),/Replacement Synthetic<\/th>[^]*?<td><bdi>2<\/bdi><\/td>/)
  assert.match(await teamTable(2),/Worker Synthetic<\/th>[^]*?<td><bdi>0<\/bdi><\/td>/)
  const rangeUrl='/workload?mode=range&from=2090-04-05&scope=team-2'
  assert.match(await (await request(rangeUrl,ownerCookie)).text(),/from=2090-04-05&amp;to=2090-04-06/)
  assert.match(await (await request(rangeUrl+'&to=2090-04-05',ownerCookie)).text(),/from=2090-04-05&amp;to=2090-04-05/)
  assert.match(await (await request('/workload?mode=range',ownerCookie)).text(),/יש לבחור תאריך התחלה תקין/)

  const overview=await (await request('/overview',workerCookie)).text()
  assert.doesNotMatch(overview,/href="\/events"/)
  assert.equal((await request('/events',workerCookie)).headers.get('location'),'/calendar?scope=personal')
  assert.equal((await request('/events',workerCookie,{})).status,403)
  assert.match(await (await request('/events',managerCookie)).text(),/name="participant"/)
  const event={team:2,title:'Invitation',start:'2090-04-07',end:'2090-04-07',fromTime:'10:00',toTime:'12:00',audience:'selected',participant:worker}
  assert.equal((await request('/events',managerCookie,event)).status,303)
  assert.match(await (await request('/calendar?date=2090-04-07&scope=personal',workerCookie)).text(),/Invitation/)
  assert.match(await (await request('/notifications',workerCookie)).text(),/זימון.*Invitation/)
  const managerId=/<option value="(W-[A-F0-9]+)">Manager Synthetic/.exec(directoryPage)[1]
  const grant={team:2,accountId:managerId,enabled:1}
  assert.equal((await request('/people/approval',managerCookie,grant)).status,403)
  assert.equal((await request('/people/approval',ownerCookie,grant)).status,303)
  assert.match(await (await request('/requests',managerCookie)).text(),/אישור סופי</)
  assert.equal((await request('/requests/review',managerCookie,{requestId:1,decision:'approve'})).status,303)
  assert.match(await (await request('/notifications',ownerCookie)).text(),/אושרה סופית.*Manager Synthetic, בסמכות שהואצלה/)

  const access={team:2,accountId:managerId,target:'manager',right:'workload'}
  assert.equal((await request('/people/permissions',managerCookie,access)).status,400)
  assert.equal((await request('/people/permissions',ownerCookie,access)).status,303)
  const saved=await (await request('/people?panel=permissions',ownerCookie)).text()
  assert.match(saved,/1 מתוך 12/)
  assert.match(saved,/name="right" value="workload" checked/)
  assert.doesNotMatch(await (await request('/tasks',managerCookie)).text(),/יצירת משימה חדשה|מחיקת משימה|עריכת משימה/)
  assert.equal((await request('/events',managerCookie,event)).status,403)
  assert.equal((await request('/tasks/cancel',managerCookie,{taskId:1})).status,400)
})

test('deputy labels and pending counts follow live delegated rights', {timeout: 60000}, async t=>{
  const {request,register,database}=await fixture(t)
  const ownerCookie=await register('Owner')
  const workerCookie=await register('Worker')
  const managerCookie=await register('Manager')
  const deputyCookie=await register('Deputy')
  const db=openAccountDatabase(database)
  let worker, deputy
  try{
    worker=db.prepare('SELECT id FROM accounts WHERE email=?').get('worker@example.test').id
    db.exec(`INSERT INTO workspace_owner SELECT 1,id FROM accounts WHERE email='owner@example.test';
      INSERT INTO account_teams VALUES (1,'Source'),(2,'Destination');`)
    db.prepare("INSERT INTO account_memberships VALUES (?,2,'employee')").run(worker)
    db.exec("INSERT INTO account_memberships SELECT id,2,'manager' FROM accounts WHERE email='manager@example.test'")
    deputy=db.prepare("SELECT id FROM accounts WHERE email='deputy@example.test'").get().id
  }finally{db.close()}
  assert.equal((await request('/requests',workerCookie,{
    start:'2090-04-05',end:'2090-04-05',reason:'Synthetic leave'
  })).status,303)
  // All four sessions stay signed in through appointment, delegation and revocation.
  const queue=async cookie=>{
    const html=await (await request('/overview',cookie)).text()
    return Number(html.match(/בקשות לטיפול<[/]small><strong>([0-9]+)<[/]strong>/)?.[1])
  }
  const assignment={accountId:deputy,role:'employee',team:'2'}
  assert.equal((await request('/people/assign',ownerCookie,assignment)).status,303)
  assert.equal((await request('/people/deputy',ownerCookie,{team:'2',accountId:deputy})).status,303)
  const deputyPage=await (await request('/account',deputyCookie)).text()
  assert.ok(deputyPage.includes('<dd>סגן מנהל הצוות</dd>'))
  assert.ok(deputyPage.includes('סגן מנהל הצוות · Destination'))
  assert.ok((await (await request('/profile?id='+deputy,ownerCookie)).text()).includes('<dd>סגן מנהל הצוות</dd>'))
  const grant={team:'2',target:'deputy',accountId:deputy}
  assert.equal(await queue(managerCookie),1)
  assert.equal(await queue(deputyCookie),0)
  // A manager hands on only what the main manager gave them, and final approval is not given by default.
  const manager=(await (await request('/people?openTeam=2',ownerCookie)).text()).match(/action="\/people\/approval".*?name="accountId" value="([^"]+)"/)[1]
  assert.equal((await request('/people/permissions',managerCookie,{...grant,right:'approve'})).status,400)
  assert.equal((await request('/people/approval',ownerCookie,{team:'2',accountId:manager,enabled:1})).status,303)
  assert.equal((await request('/people/permissions',managerCookie,{...grant,right:'approve'})).status,303)
  assert.equal(await queue(deputyCookie),1)
  assert.equal((await request('/requests',deputyCookie,{
    start:'2090-04-08',end:'2090-04-08',reason:'Synthetic absence'
  })).status,303)
  assert.equal(await queue(deputyCookie),1)
  assert.equal((await request('/requests/review',deputyCookie,{requestId:2,decision:'approve'})).status,400)
  assert.equal((await request('/people/permissions',managerCookie,grant)).status,303)
  assert.equal(await queue(deputyCookie),0)
  assert.equal((await request('/requests/review',deputyCookie,{requestId:1,decision:'approve'})).status,400)
  assert.equal((await request('/people/deputy',ownerCookie,{team:'2',accountId:''})).status,303)
  assert.ok(!(await (await request('/account',deputyCookie)).text()).includes('סגן מנהל הצוות'))
})

test('a large team is sent one page at a time and people are found by name', {timeout: 60000}, async t=>{
  const {request,register,database}=await fixture(t)
  const ownerCookie=await register('Owner')
  const managerCookie=await register('Manager')
  const db=openAccountDatabase(database)
  try{
    db.exec(`INSERT INTO workspace_owner SELECT 1,id FROM accounts WHERE email='owner@example.test';
      INSERT INTO account_teams VALUES (1,'Large'),(2,'Small');
      INSERT INTO account_memberships SELECT id,1,'manager' FROM accounts WHERE email='manager@example.test';`)
    const row=db.prepare("SELECT * FROM accounts WHERE email='manager@example.test'").get(),columns=Object.keys(row)
    const insert=db.prepare(`INSERT INTO accounts(${columns}) VALUES (${columns.map(()=>'?')})`)
    // One commit for all of them. A commit for each person takes too long on a slow disk.
    db.exec('BEGIN')
    for(let index=1;index<=1000;index++){
      const id='W-'+String(index).padStart(16,'0')
      insert.run(...columns.map(key=>({...row,id,first_name:'Person',last_name:String(index).padStart(4,'0'),email:id+'@example.test'})[key]))
      db.prepare("INSERT INTO account_memberships VALUES (?,1,'employee')").run(id)
    }
    // A team that fits on one page can be searched from its eleventh person.
    for(const [index,{id}] of db.prepare("SELECT id FROM accounts WHERE id LIKE 'W-%' ORDER BY id LIMIT 11").all().entries()){
      insert.run(...columns.map(key=>({...row,id:id+'-small',first_name:'Small',last_name:String(index),email:id+'-small@example.test'})[key]))
      db.prepare("INSERT INTO account_memberships VALUES (?,2,'employee')").run(id+'-small')
    }
    db.exec('COMMIT')
  }finally{db.close()}
  const page=async(path,cookie=ownerCookie)=>(await request(path,cookie)).text()
  const names=html=>[...html.split('class="org-members')[1].split('</ul>')[0].matchAll(/<strong>([^<]+)/g)].map(match=>match[1])

  const closed=await page('/people')
  assert.doesNotMatch(closed,/Person \d/)
  assert.match(closed,/1,001 חברי צוות/)
  const first=await page('/people?openTeam=1')
  assert.equal(names(first).length,20)
  assert.match(first,/מתוך 1,001 אנשים/)
  assert.match(first,/עמוד 1 מתוך 51/)
  assert.ok(first.length<80000)
  assert.deepEqual(names(await page('/people?openTeam=1&page=51')),['Person 1000'])
  assert.deepEqual(names(await page('/people?openTeam=1&member=0777')),['Person 0777'])
  assert.deepEqual(names(await page('/people?q=0777')),['Person 0777'])
  const small=await page('/people?openTeam=2')
  assert.equal(names(small).length,11)
  assert.match(small,/type="search" name="member"/)
  assert.doesNotMatch(small,/עמוד 1 מתוך/)
  assert.match(await page('/people?openTeam=1&member=nobody'),/לא נמצאו אנשים/)

  const report=await page('/workload?open=1&order=most&page=2')
  assert.equal(report.match(/class="workspace-hours"/g).length>0&&report.match(/<th scope="row">Person \d/g).length,20)

  const find=(query,cookie=ownerCookie)=>request('/people/find?'+new URLSearchParams(query),cookie)
  assert.deepEqual(await (await find({kind:'deputy',team:1,q:'person 0999'})).json(),[{id:'W-0000000000000999',name:'Person 0999'}])
  assert.equal((await (await find({kind:'manager',team:1,q:''})).json()).length,20)
  for(const query of [{kind:'deputy',team:1},{kind:'manager',team:1},{kind:'preview'},{kind:'replacement',event:1}])
    assert.equal((await find(query,managerCookie)).status,400)
  assert.equal((await find({kind:'deputy',team:1},'')).status,400)
  // The search boxes offer matches from all the teams that the viewer sees, from the second letter, and say how many more there are.
  const offers=async(query,cookie)=>(await find(query,cookie)).json()
  assert.deepEqual(await offers({kind:'person',q:'p'}),[])
  const many=await offers({kind:'person',q:'pe'})
  assert.equal(many.length,9)
  assert.match(many[8].name,/992/)
  const [exact]=await offers({kind:'person',q:'person 0999'})
  assert.equal(exact.href,'/profile?id=W-0000000000000999')
  assert.ok(exact.note)
  assert.match((await offers({kind:'load',q:'person 0999',mode:'daily'}))[0].href,/^\/workload\?mode=daily&open=1&member=/)
  assert.equal((await offers({kind:'person',q:'small'})).length,9)
  assert.deepEqual(await offers({kind:'person',q:'small'},managerCookie),[])
  assert.deepEqual(await offers({kind:'load',q:'small',team:2},managerCookie),[])
  assert.equal((await find({kind:'person',q:'small'},'')).status,400)
})

test('leave requests are divided by team, with the nearest departure first', {timeout: 60000}, async t=>{
  const {request,register,database}=await fixture(t)
  const ownerCookie=await register('Owner'),managerCookie=await register('Manager')
  const db=openAccountDatabase(database)
  try{
    db.exec(`INSERT INTO workspace_owner SELECT 1,id FROM accounts WHERE email='owner@example.test';
      INSERT INTO account_teams VALUES (1,'Alpha'),(2,'Beta');
      INSERT INTO account_memberships SELECT id,1,'manager' FROM accounts WHERE email='manager@example.test'`)
    const person=db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?)'),member=db.prepare("INSERT INTO account_memberships VALUES (?,?,'employee')")
    for(const [id,team] of [['a',1],['b',2]]){person.run(id,`${id}@example.test`,id,'Sample','','');member.run(id,team)}
    const leave=db.prepare('INSERT INTO account_requests (id,account_id,team_id,start_date,end_date,reason,status) VALUES (?,?,?,?,?,?,?)')
    const time=db.prepare('INSERT INTO account_request_times VALUES (?,?,?,?,?)')
    const add=(id,account,team,day,hour,status)=>{
      leave.run(id,account,team,day,day,'Reason '+id,status)
      time.run(id,`${day}T${hour}:00`,`${day}T23:00`,`${day}T${hour}:00`,`${day}T23:00`)
    }
    db.exec('BEGIN')
    // Two on one day differ by the hour, and the request that was sent last leaves first.
    add(1,'a',1,'2090-04-07','09','final')
    add(2,'a',1,'2090-04-05','18','final')
    add(3,'a',1,'2090-04-05','07','final')
    add(4,'b',2,'2090-04-04','10','final')
    add(5,'b',2,'2090-04-01','10','approved')
    add(6,'a',1,'2090-04-02','10','rejected')
    // The owner sees an approved request when the team manager passed it on.
    db.exec("INSERT INTO account_request_history (request_id,actor_id,action) SELECT request.id,accounts.id,'final' FROM accounts,account_requests request WHERE email='manager@example.test' AND request.id IN (4,5)")
    for(let id=7;id<32;id++)add(id,'b',2,`2090-05-${String(id-5).padStart(2,'0')}`,'10','final')
    db.exec('COMMIT')
  }finally{db.close()}
  const page=async(path,cookie=ownerCookie)=>(await request(path,cookie)).text()
  const order=html=>[...html.matchAll(/id="request-(\d+)"/g)].map(match=>Number(match[1]))

  const teams=await page('/requests')
  assert.deepEqual([...teams.matchAll(/id="request-team-(\d)"/g)].map(match=>match[1]),['2','1'])
  assert.deepEqual(order(teams),[4,7,8,9,10,11,3,2,1,5,6])
  assert.match(teams,/ועוד 20 בקשות שמחכות, לכל הבקשות של הצוות/)
  // Everything that waits is counted on top and in the menu, and what is already approved is folded apart from it.
  assert.match(teams,/<strong>29<\/strong><div><h2>בקשות מחכות לאישור שלך/)
  assert.match(teams,/Beta · 26</)
  assert.match(teams,/<span[^>]*>בקשות ואישורים<\/span> <em>29<\/em>/)
  assert.match(teams,/<details class="panel request-past"><summary>מאושרות, עוד לא הסתיימו · 1</)
  assert.match(await page('/requests?filter=approved'),/<strong>29<\/strong>[\s\S]*<details class="panel request-past" open><summary>מאושרות/)
  // The recommendation shows in the row, before anything is opened.
  const summary=id=>teams.split(`id="request-${id}"`)[1].split('</summary>')[0]
  assert.match(summary(4),/request-advice".*מומלץ לאשר<\/strong> <span>Manager Synthetic/)
  assert.match(summary(3),/אין המלצה של מנהל הצוות/)
  assert.doesNotMatch(summary(5),/request-advice/)
  // The shortage answers are worked out in the background, so the page opens at once and says so until they are ready.
  assert.match(summary(4),/data-live="summary"/)
  // The rows were added straight to the database, so any change through the site starts the checks.
  await register('Another')
  let checked=teams
  while(/ data-waiting>/.test(checked.split('id="request-4"')[1].split('</summary>')[0])){
    await new Promise(resolve=>setTimeout(resolve,100))
    checked=await page('/requests')
  }
  assert.match(checked.split('id="request-4"')[1].split('</summary>')[0],/request-effect is-fine"[^>]*>אין חוסר/)

  assert.deepEqual(order(await page('/requests?view=time')).slice(0,5),[4,3,2,1,7])
  const alpha=await page('/requests?team=1')
  assert.deepEqual(order(alpha),[3,2,1,6])
  assert.deepEqual(order(await page('/requests?team=2&mine=2')),[26,27,28,29,30,31,5])
  // A notice can lead to a request that is on a later page.
  assert.ok(order(await page('/requests?open=31')).includes(31))
  assert.deepEqual(order(await page('/requests?filter=approved')),[5])

  const own=await page('/requests?team=2',managerCookie)
  assert.deepEqual(order(own),[3,2,1,6])
  assert.doesNotMatch(own,/class="request-scope"|id="request-team-/)
})
