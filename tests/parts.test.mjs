// The small parts of the server, each on its own.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { statements } from '../src/data/statements.mjs'
import { transactions } from '../src/data/transactions.mjs'
import { attemptLimit } from '../src/http/attempts.mjs'
import { previewIdOf, sessionHashOf, sessions } from '../src/http/sessions.mjs'
import { hashPassword, matches, passwordError } from '../src/passwords.mjs'
import { decides, decisionRole } from '../src/request-decisions.mjs'
import { clockStamp, nameInTeam, teamOrder } from '../src/words.mjs'

function numbers() {
  const db=new DatabaseSync(':memory:')
  db.exec('CREATE TABLE numbers(value INTEGER)')
  const {all,one,run}=statements(db)
  return {...transactions(db),list:all('SELECT value FROM numbers ORDER BY value'),first:one('SELECT value FROM numbers ORDER BY value'),add:run('INSERT INTO numbers VALUES (?)')}
}

test('Sign-in attempts are limited for one name and for everyone, and start again after a minute', ()=>{
  let time=0
  const {rateLimited,forgetAttempt}=attemptLimit(20,()=>time)
  for(let i=0;i<12;i++)assert.equal(rateLimited('dana'),false)
  assert.equal(rateLimited('dana'),true)
  for(let i=0;i<7;i++)assert.equal(rateLimited('someone '+i),false)
  assert.equal(rateLimited('one more'),true)
  time=60000
  assert.equal(rateLimited('dana'),false)
  // Signing in correctly many times is not an attack.
  for(let i=0;i<40;i++){
    forgetAttempt('dana')
    assert.equal(rateLimited('dana'),false)
  }
})

test('A password is kept as a salted hash and only the right one matches', async()=>{
  const password='a long enough password',[first,second]=await Promise.all([hashPassword(password),hashPassword(password)])
  assert.notEqual(first.verifier,second.verifier)
  assert.ok(!JSON.stringify(first).includes(password))
  assert.equal(await matches(password,first),true)
  assert.equal(await matches(password+'!',first),false)
  assert.equal(await matches('',first),false)
  assert.equal(await matches(password,undefined),false)
  assert.ok(passwordError('short'))
  assert.ok(passwordError('x'.repeat(129)))
  assert.equal(passwordError(password),'')
})

test('A session cookie is closed to scripts and other sites, and its token is never stored', ()=>{
  const saved=[],headers={},res={setHeader:(name,value)=>{headers[name]=value},writeHead:()=>res,end(){}}
  sessions({origin:'https://example.test',accounts:{startSession:hash=>saved.push(hash)}}).start(res,'W-1')
  const cookie=headers['Set-Cookie'][0]
  for(const flag of ['HttpOnly','SameSite=Strict','Secure'])assert.ok(cookie.includes(flag),flag)
  assert.ok(!cookie.includes(saved[0]))
  assert.equal(sessionHashOf({headers:{cookie:'other=1; '+cookie.split(';')[0]}}),saved[0])
  assert.equal(sessionHashOf({headers:{cookie:'workforce_session=guess'}}),undefined)
  assert.equal(previewIdOf({headers:{cookie:"workforce_preview=W-1' OR 1=1"}}),undefined)
})

test('A trial and a snapshot leave nothing behind, also when they fail', ()=>{
  const store=numbers()
  store.add(1)
  assert.equal(store.trial(()=>{
    store.add(2)
    assert.equal(store.trial(()=>{store.add(3);return store.list().length}),3)
    return store.list().length
  }),2)
  assert.throws(()=>store.trial(()=>{store.add(4);throw Error('no')}),/no/)
  assert.throws(()=>store.snapshot(()=>{throw Error('no')}),/no/)
  store.begin()
  store.add(5)
  store.rollback()
  assert.deepEqual(store.list().map(row=>row.value),[1])
  store.begin()
  store.add(0)
  store.commit()
  assert.equal(store.first().value,0)
})

test('Each leave request waits for the right person', ()=>{
  const request={status:'review',team_id:1,account_id:'employee'}
  const manager={role:'manager',accountId:'manager',rights:['approve']},owner={role:'owner',accountId:'owner',rights:[]}
  const deputy={role:'employee',deputy:true,accountId:'deputy',rights:['reject']}
  assert.equal(decides(manager,request),true)
  assert.equal(decides(owner,request),false)
  assert.equal(decides(owner,{...request,status:'final'}),true)
  assert.equal(decisionRole({...owner,team:{team_id:1}},request).own,true)
  assert.equal(decides(deputy,request),true)
  assert.equal(decides(deputy,{...request,account_id:'deputy'}),false)
  assert.equal(decides({...deputy,rights:['staff']},request),false)
  assert.equal(decides(manager,{...request,cancelled:1}),false)
})

test('Names and times are written the way people read them', ()=>{
  assert.deepEqual(['צוות 10','צוות 2'].sort(teamOrder),['צוות 2','צוות 10'])
  assert.equal(clockStamp('2026-02-28T24:00'),'2026-03-01T00:00')
  assert.equal(clockStamp('2026-02-28T08:30'),'2026-02-28T08:30')
  assert.equal(nameInTeam({first_name:'נועה',last_name:'צוות 2',team_name:'צוות 2'}),'נועה')
  assert.equal(nameInTeam({first_name:'נועה',last_name:'ארז',team_name:'צוות 2'}),'נועה ארז')
})
