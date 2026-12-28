// The part of node:sqlite that the site uses, on the official WebAssembly build of SQLite.
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { given } from '../given.mjs'

const {wasm}=await given
const sqlite3=await sqlite3InitModule({
  print(){},printErr(){},
  instantiateWasm(imports,done){WebAssembly.instantiate(wasm,imports).then(instance=>done(instance,wasm))}
})
const {capi}=sqlite3

// Statements stay prepared, because a page asks the same questions many times.
const kept=600
const files=new Map()

class Statement {
  #open;#sql
  constructor(open,sql) {
    this.#open=open
    this.#sql=sql
    this.#prepared()
  }
  #prepared() {
    const {db,statements}=this.#open
    let statement=statements.get(this.#sql)
    if(statement)statements.delete(this.#sql)
    else{
      statement=db.prepare(this.#sql)
      if(statements.size>=kept){
        const [oldest,unused]=statements.entries().next().value
        unused.finalize()
        statements.delete(oldest)
      }
    }
    statements.set(this.#sql,statement)
    return statement
  }
  #run(values,read) {
    const statement=this.#prepared()
    try{
      for(const [index,value] of values.entries()){
        if(value!==null&&!['string','number','bigint'].includes(typeof value)&&!(value instanceof Uint8Array))
          throw TypeError(`Provided value cannot be bound to SQLite parameter ${index+1}.`)
        statement.bind(index+1,value)
      }
      return read(statement)
    }finally{
      statement.reset()
      statement.clearBindings()
    }
  }
  get(...values) {
    return this.#run(values,statement=>statement.step()?statement.get(Object.create(null)):undefined)
  }
  all(...values) {
    return this.#run(values,statement=>{
      const rows=[]
      while(statement.step())rows.push(statement.get(Object.create(null)))
      return rows
    })
  }
  run(...values) {
    return this.#run(values,statement=>{
      while(statement.step());
      const {db}=this.#open
      return {changes:capi.sqlite3_changes(db.pointer),lastInsertRowid:Number(capi.sqlite3_last_insert_rowid(db.pointer))}
    })
  }
}

export class DatabaseSync {
  #open;#path
  constructor(path) {
    this.#path=path
    this.#open=files.get(path)||{db:new sqlite3.oo1.DB(':memory:'),statements:new Map()}
    // Opening the same name again gives the same data, as with a file.
    if(path!==':memory:')files.set(path,this.#open)
  }
  exec(sql){this.#open.db.exec(sql)}
  prepare(sql){return new Statement(this.#open,sql)}
  location(){return this.#path===':memory:'?null:this.#path}
  close() {
    if(this.#path!==':memory:')return
    for(const statement of this.#open.statements.values())statement.finalize()
    this.#open.db.close()
  }
}
// A worker has a memory of its own, so a database travels to it as bytes and becomes a file there.
export const bytesOf=path=>capi.sqlite3_js_db_export(files.get(path).db.pointer)
export const placeFile=(path,bytes)=>capi.sqlite3_js_posix_create_file(path,bytes)
