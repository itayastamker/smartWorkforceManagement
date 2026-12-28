// A query becomes a function: one() gives the first row, all() every row, and run() changes data.
// It is prepared when it is first used and kept, so each one is read by SQLite once.
export function statements(db) {
  const as=how=>sql=>{
    let ready
    return (...values)=>(ready??=db.prepare(sql))[how](...values)
  }
  return {one:as('get'),all:as('all'),run:as('run')}
}
