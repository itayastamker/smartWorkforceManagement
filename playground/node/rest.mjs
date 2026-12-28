// Small parts of other Node.js modules, only what the server reaches here.
export const promisify=work=>(...args)=>new Promise((resolve,reject)=>work(...args,(error,value)=>error?reject(error):resolve(value)))
// One helper for leave checks, and one more for whoever waits. More would only fill the memory of a phone.
export const availableParallelism=()=>2
// The page itself holds the styles, the fonts and the scripts.
export const readFile=async()=>Buffer.alloc(0)
export const readFileSync=()=>Buffer.alloc(0)

const missing=()=>{throw Error('Not available in the playground')}
export { missing as crc32, missing as existsSync, missing as mkdirSync, missing as join }
