// Several writes that are saved together or not at all.
export function transactions(db) {
  return {
    begin:()=>db.exec('BEGIN IMMEDIATE'),
    commit:()=>db.exec('COMMIT'),
    rollback:()=>db.exec('ROLLBACK'),
    // Everything that is read inside comes from the same moment.
    snapshot(work) {
      db.exec('BEGIN')
      try{return work()}
      finally{db.exec('ROLLBACK')}
    },
    // Makes changes, reads what they would do, and takes them back. One trial can run inside another.
    trial(work) {
      db.exec('SAVEPOINT trial')
      try{return work()}
      finally{db.exec('ROLLBACK TO trial; RELEASE trial')}
    }
  }
}
