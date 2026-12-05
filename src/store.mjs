import { DatabaseSync } from 'node:sqlite'

export function openStore(path = ':memory:', today = new Date()) {
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA foreign_keys=ON;
    PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS people(id INTEGER PRIMARY KEY, name TEXT NOT NULL, manager INTEGER REFERENCES people);
    CREATE TABLE IF NOT EXISTS shifts(id INTEGER PRIMARY KEY, person INTEGER NOT NULL REFERENCES people, start TEXT NOT NULL, end TEXT NOT NULL, label TEXT NOT NULL, CHECK(start < end));
    CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY, person INTEGER NOT NULL REFERENCES people, start TEXT NOT NULL, end TEXT NOT NULL, reason TEXT NOT NULL, state TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, CHECK(start < end));
    CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY, request INTEGER NOT NULL REFERENCES requests, actor INTEGER NOT NULL REFERENCES people, action TEXT NOT NULL, note TEXT NOT NULL, at TEXT DEFAULT CURRENT_TIMESTAMP);
  `)
  const one = (sql,...args) => db.prepare(sql).get(...args)
  const all = (sql,...args) => db.prepare(sql).all(...args)
  const run = (sql,...args) => db.prepare(sql).run(...args)
  function atomic(work) {
    db.exec('BEGIN IMMEDIATE')
    try { const result = work(); db.exec('COMMIT'); return result }
    catch (error) { db.exec('ROLLBACK'); throw error }
  }
  atomic(() => {
    if (one('SELECT id FROM people LIMIT 1')) return
    db.exec("INSERT INTO people VALUES(1,'Robin Blake',NULL),(2,'Casey Reed',1),(3,'Alex Lee',2),(4,'Sam Lane',2)")
    const monday = new Date(today)
    monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay()+6)%7)
    for (let i=0; i<5; i++) {
      const day = monday.toISOString().slice(0,10)
      run('INSERT INTO shifts(person,start,end,label) VALUES(?,?,?,?)', i%2 ? 4 : 3, day+'T09:00',day+'T13:00',i%2 ? 'Workshop support' : 'Visitor desk')
      monday.setUTCDate(monday.getUTCDate()+1)
    }
  })
  function submit(person,start,end,reason) {
    if (![start,end].every(validTime) || end<=start || !reason?.trim() || reason.length>1000) throw Error('Enter a valid interval and a reason of up to 1,000 characters.')
    return atomic(() => {
      const route = one('SELECT m.manager AS final FROM people p JOIN people m ON p.manager=m.id WHERE p.id=?',person)
      if (!route?.final) throw Error('This demo supports requests from employees with two review levels.')
      if (one("SELECT id FROM requests WHERE person=? AND state IN ('Review','Final review','Approved') AND start<? AND end>?",person,end,start)) throw Error('An active request overlaps this interval.')
      const id = Number(run("INSERT INTO requests(person,start,end,reason,state) VALUES(?,?,?,?,'Review')",person,start,end,reason.trim()).lastInsertRowid)
      run("INSERT INTO history(request,actor,action,note) VALUES(?,?,'Submitted','')",id,person)
      return id
    })
  }
  const queueSQL = 'SELECT r.*,p.name,p.manager,m.manager AS final FROM requests r JOIN people p ON p.id=r.person JOIN people m ON m.id=p.manager'
  function decide(actor,id,version,action,note='') {
    return atomic(() => {
      const r = one(queueSQL+' WHERE r.id=?',id)
      if (!r || r.version!==version) throw Error('The request changed. Refresh before acting.')
      const next = transitions(actor,r)[action]
      if (typeof next !== 'string') throw Error('Action unavailable.')
      if (['Reject','Cancel','Forward'].includes(action) && !note.trim()) throw Error('Add a decision note.')
      if (note.length>1000) throw Error('Decision note is too long.')
      if (next==='Approved' && one('SELECT id FROM shifts WHERE person=? AND start<? AND end>?',r.person,r.end,r.start)) throw Error('An assigned shift overlaps this request. Resolve the assignment first.')
      run('UPDATE requests SET state=?,version=version+1 WHERE id=?',next,id)
      run('INSERT INTO history(request,actor,action,note) VALUES(?,?,?,?)',id,actor,action,note.trim())
    })
  }
  return { close:()=>db.close(),submit,decide,
    assign(actor,id,previous,person) {
      return atomic(() => {
        const shift=one('SELECT * FROM shifts WHERE id=?',id)
        if (!shift || shift.person!==previous) throw Error('Assignment changed. Refresh before acting.')
        const teamMember = who => one('SELECT p.id FROM people p JOIN people m ON m.id=p.manager WHERE p.id=? AND (p.manager=? OR m.manager=?) AND m.manager IS NOT NULL',who,actor,actor)
        if (!teamMember(previous) || !teamMember(person)) throw Error('Assignment outside your team.')
        if (one("SELECT id FROM requests WHERE person=? AND state='Approved' AND start<? AND end>?",person,shift.end,shift.start) ||
            one('SELECT id FROM shifts WHERE person=? AND id<>? AND start<? AND end>?',person,id,shift.end,shift.start)) throw Error('This employee is unavailable.')
        run('UPDATE shifts SET person=? WHERE id=?',person,id)
      })
    },
    people:()=>all('SELECT * FROM people ORDER BY id DESC'),
    requests:actor=>all(queueSQL+' WHERE r.person=? OR p.manager=? OR (m.manager=? AND EXISTS (SELECT 1 FROM history h WHERE h.request=r.id AND h.action=\'Forward\')) ORDER BY r.id DESC',actor,actor,actor),
    shifts:(start,end)=>all('SELECT s.*,p.name FROM shifts s JOIN people p ON p.id=s.person WHERE s.start<? AND s.end>? ORDER BY s.start',end,start),
    history:(id)=>all('SELECT h.action,h.note,h.at,p.name FROM history h JOIN people p ON p.id=h.actor WHERE request=? ORDER BY h.id',id)
  }
}
function validTime(value) {
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return false
  const d = new Date(value+'Z')
  return Number.isFinite(+d) && d.toISOString().slice(0,16)===value
}
export function transitions(actor,r) {
  if (r.person===actor) return ['Review','Final review','Approved'].includes(r.state) ? {Cancel:'Cancelled'} : {}
  if (actor===r.manager && r.state==='Review') return {Forward:'Final review',Reject:'Rejected'}
  if (actor===r.final && r.state==='Final review') return {Approve:'Approved',Reject:'Rejected'}
  return {}
}
