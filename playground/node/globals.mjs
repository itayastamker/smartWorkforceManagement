// What the server expects from Node.js as globals. The build adds this file wherever one of the names is used.
export { Buffer } from 'buffer'
export const process={env:{},versions:{node:'24'}}

// Timers of Node.js are objects with unref(). A browser accepts these objects back in clearTimeout as well.
const timer=start=>(...args)=>Object.assign(new Number(start(...args)),{ref(){return this},unref(){return this}})
export const setTimeout=timer(globalThis.setTimeout.bind(globalThis))
export const setInterval=timer(globalThis.setInterval.bind(globalThis))
export const setImmediate=(work,...args)=>setTimeout(work,0,...args)
