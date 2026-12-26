import {randomBytes} from 'node:crypto'
import {openAccountDatabase} from './account-db.mjs'
import {accountWorkspace} from './account-workspace.mjs'

const names=[
  'מיה רז','אורי שקד','שחר לוי','ליאור גפן','עדי גולד','איתי רון','אלה רזיאל','אופיר סלע',
  'דנה אלון','עומר נבון','טל ברק','נועה ארז','יובל רגב','עמית כרמי','רועי פלד','אילה אור',
  'אלון גלעד','יעל הלוי','שקד צור','גל ניר','נדב קשת','שירה חן','תום גבע','רותם דגן'
]
const db=openAccountDatabase()
db.exec('BEGIN IMMEDIATE')
try{
  const teams=db.prepare('SELECT id FROM account_teams WHERE id NOT IN (SELECT team_id FROM account_team_archives) ORDER BY id LIMIT 3').all()
  let added=0
  for(const [index,team] of teams.entries()){
    for(let i=0;i<8;i++){
      const n=index*8+i
      const [first,last]=names[n].split(' ')
      const id='W-'+randomBytes(8).toString('hex').toUpperCase()
      const result=db.prepare('INSERT INTO accounts VALUES (?,?,?,?,?,?) ON CONFLICT(email) DO NOTHING')
        .run(id,'sample.roster.'+n+'@example.test',first,last,randomBytes(16).toString('hex'),randomBytes(64).toString('hex'))
      if(result.changes){
        db.prepare("INSERT INTO account_memberships VALUES (?,?,'employee')").run(id,team.id)
        added++
      }
    }
  }
  accountWorkspace(db).syncShifts(null,'roster')
  db.exec('COMMIT')
  console.log('Added synthetic employees:',added)
}finally{db.close()}
