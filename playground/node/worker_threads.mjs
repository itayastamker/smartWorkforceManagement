import { given } from '../given.mjs'
import { bytesOf, placeFile } from './sqlite.mjs'

const {wasm,checks}=await given
const code=checks&&URL.createObjectURL(new Blob([checks],{type:'text/javascript'}))

// In the server: a browser worker that gets the current database with every job.
export class Worker {
  #worker=new globalThis.Worker(code)
  constructor(){this.#worker.postMessage({wasm})}
  on(event,listener) {
    if(event==='message')this.#worker.addEventListener('message',({data})=>listener(data))
    if(event==='error')this.#worker.addEventListener('error',event=>listener(Error(event.message)))
    return this
  }
  postMessage(message){this.#worker.postMessage({...message,file:bytesOf(message.path)})}
  terminate(){this.#worker.terminate()}
  ref(){}
  unref(){}
}

// In that worker.
export const parentPort={
  on(event,listener) {
    globalThis.addEventListener('message',({data:{file,...message}})=>{
      if(!file)return
      placeFile(message.path,file)
      listener(message)
    })
  },
  postMessage:message=>globalThis.postMessage(message)
}
