import test from 'node:test'
import assert from 'node:assert/strict'
import {openStore} from '../src/store.mjs'

function fixture(t) {
  const db=openStore(':memory:',new Date('2026-01-05T00:00Z'))
  t.after(()=>db.close())
  return db
}
test('approval is scoped, versioned and protects subsequent assignments',t=>{
  const db=fixture(t)
  const id=db.submit(4,'2026-01-05T09:00','2026-01-05T12:00','Class')
  assert.equal(db.requests(3).length,0)
  assert.equal(db.requests(1).length,0)
  assert.throws(()=>db.decide(4,id,1,'Approve'))
  db.decide(2,id,1,'Forward','Flexible: no assigned shift')
  assert.throws(()=>db.decide(2,id,1,'Reject','Stale decision'))
  db.decide(1,id,2,'Approve')
  assert.throws(()=>db.assign(2,1,3,4))
  db.decide(4,id,3,'Cancel','Class cancelled')
  db.assign(2,1,3,4)
  assert.equal(db.history(id).length,4)
})
test('an assigned shift blocks approval until reassigned',t=>{
  const db=fixture(t)
  const id=db.submit(3,'2026-01-05T08:00','2026-01-05T10:00','Class')
  db.decide(2,id,1,'Forward','Coverage needed')
  assert.throws(()=>db.decide(1,id,2,'Approve'))
  assert.equal(db.requests(3)[0].version,2)
  assert.throws(()=>db.assign(3,1,3,4))
  db.assign(2,1,3,4)
  db.decide(1,id,2,'Approve')
})
test('validation rejects impossible dates and overlap but allows touching intervals',t=>{
  const db=fixture(t)
  assert.throws(()=>db.submit(3,'2026-02-30T09:00','2026-03-03T10:00','Class'))
  db.submit(3,'2026-02-01T09:00','2026-02-01T10:00','Class')
  assert.throws(()=>db.submit(3,'2026-02-01T09:30','2026-02-01T11:00','Class'))
  db.submit(3,'2026-02-01T10:00','2026-02-01T11:00','Class')
})
