// Keeps the parts of the server apart, as docs/ARCHITECTURE.md describes them. A new file that mixes them fails here.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root=fileURLToPath(new URL('../src',import.meta.url))
const files=readdirSync(root,{recursive:true}).filter(name=>name.endsWith('.mjs')).map(name=>name.replaceAll('\\','/'))
const text=new Map(files.map(name=>[name,readFileSync(join(root,name),'utf8')]))
const imports=new Map(files.map(name=>[name,[...text.get(name).matchAll(/^import\s[^'"]*['"](\.[^'"]+)['"]/gm)]
  .map(([,path])=>relative(root,join(root,dirname(name),path)).replaceAll('\\','/'))]))
const inside=folder=>files.filter(name=>name.startsWith(folder+'/'))

// Everything that a file needs, also through other files.
function reach(name,seen=new Set()) {
  for(const next of imports.get(name)||[])if(!seen.has(next)){
    seen.add(next)
    reach(next,seen)
  }
  return seen
}

const planner=['shift-optimizer.mjs','even-plan.mjs','schedule-balance.mjs','schedule.mjs','after-leave.mjs','duty-stretch.mjs','plan-check.mjs']
const rules=['account-workspace.mjs','saved-shifts.mjs','permissions.mjs','workload.mjs','workload-exceptions.mjs','exception-solutions.mjs','event-ranking.mjs',...inside('rules')]
const views=['workspace-calendar.mjs','workspace-inputs.mjs','workspace-layout.mjs','workspace-ui.mjs','people-lists.mjs','assistant-views.mjs','pilot-views.mjs','load-reasons.mjs',...inside('pages')]
// Storage that is not part of one workspace, and commands that fill or copy a database.
const storage=['account-db.mjs','sqlite.mjs','pilot.mjs','backup-pilot.mjs','bootstrap-owner.mjs','seed-roster.mjs','demo-data.mjs',...inside('data')]

test('Every file that a layer names exists, and every import was found', ()=>{
  for(const name of [...planner,...rules,...views,...storage])assert.ok(text.has(name),name)
  for(const [name,list] of imports)for(const next of list)assert.ok(text.has(next)||!next.endsWith('.mjs'),`${name} imports ${next}`)
  assert.ok(reach('account-server.mjs').has('rules/requests.mjs'))
})

test('SQL is written only in the storage files', ()=>{
  const sql=/\.(prepare|exec)\(\s*['"`]|\b(SELECT\s[\w*(].*\sFROM|INSERT INTO|DELETE FROM|UPDATE \w+ SET)\s/
  const found=files.filter(name=>sql.test(text.get(name)))
  assert.deepEqual(found.filter(name=>!storage.includes(name)),[])
  assert.ok(found.includes('data/requests.mjs'))
})

const barred=(from,to)=>from.flatMap(name=>[...reach(name)].filter(next=>to.includes(next)).map(next=>`${name} -> ${next}`))

test('The planner knows no rules, storage or pages', ()=>{
  assert.deepEqual(barred(planner,[...rules,...storage,...views,...inside('http')]),[])
})

test('The rules know no pages and no requests', ()=>{
  assert.deepEqual(barred(rules,[...views,...inside('http')]),[])
  for(const name of rules)assert.doesNotMatch(text.get(name),/<\/[a-z]+>/,name+' holds HTML')
})

test('The pages get the rules as an argument and know no storage or requests', ()=>{
  assert.deepEqual(barred(views,[...storage,...inside('http'),'account-workspace.mjs']),[])
})

test('Storage knows nothing of the layers above it', ()=>{
  assert.deepEqual(barred(inside('data'),[...rules,...views,...planner,...inside('http')]),[])
})

test('The second opinion on a plan shares no code with the planner', ()=>{
  assert.deepEqual([...reach('plan-check.mjs')],['duty-settings.mjs'])
})
