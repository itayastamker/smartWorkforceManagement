// Packs the whole site into one page that needs no server: node build.mjs [folder]
import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here=fileURLToPath(new URL('.',import.meta.url)),file=name=>resolve(here,name)
const folder=resolve(process.argv[2]||file('dist'))
// Old enough for phones that still get updates, new enough for "await" outside functions.
const target=['chrome111','edge111','firefox115','safari16.4']

const nodeModules={
  name:'node-modules',
  setup(tool) {
    const own={http:'http',crypto:'crypto',worker_threads:'worker_threads',sqlite:'sqlite'}
    tool.onResolve({filter:/^node:/},({path})=>({path:file(`node/${own[path.slice(5)]||'rest'}.mjs`)}))
    // The site loads SQLite in a way of its own, for a clear message on an old Node.js.
    tool.onResolve({filter:/\/sqlite\.mjs$/},({importer})=>importer.includes('playground')?undefined:{path:file('node/sqlite.mjs')})
  }
}
const pageParts={
  name:'page-parts',
  setup(tool) {
    tool.onLoad({filter:/account\.css$/},async({path})=>{
      const css=await readFile(path,'utf8')
      const fonts=new Map(await Promise.all([...new Set(css.match(/\/fonts\/[\w-]+\.woff2/g))].map(async name=>
        [name,(await readFile(resolve(path,'..'+name))).toString('base64')])))
      return {loader:'text',contents:css.replace(/\/fonts\/[\w-]+\.woff2/g,name=>`data:font/woff2;base64,${fonts.get(name)}`)}
    })
    tool.onResolve({filter:/\?(text|bundled)$/},({path,resolveDir})=>{
      const [name,how]=path.split('?')
      return {path:resolve(resolveDir,name),namespace:how}
    })
    tool.onLoad({filter:/./,namespace:'text'},async({path})=>({loader:'text',contents:await readFile(path,'utf8')}))
    // The scripts of the pages use the place that the shell gives them instead of the browser's own.
    tool.onLoad({filter:/./,namespace:'bundled'},async({path})=>({loader:'text',contents:await bundle(path,{format:'iife',banner:{js:'const place=frameElement.place;'},
      define:{'window.location':'place.location',location:'place.location',history:'place.history',fetch:'place.fetch'}})}))
  }
}
async function bundle(entry,options) {
  const {outputFiles:[{text}]}=await build({entryPoints:[entry],bundle:true,write:false,minify:true,target,legalComments:'inline',logLevel:'error',...options})
  return text
}
// Browsers start a worker of a page that was opened from a file only as a plain script, so its "await" gets a function.
const worker=async name=>`(async()=>{${await bundle(file(name),{format:'esm',plugins:[nodeModules],inject:[file('node/globals.mjs')],
  define:{'import.meta.url':'"https://playground.invalid/"'}})}})()`

const [template,sqlite,server,checks,shell]=await Promise.all([
  readFile(file('index.html'),'utf8'),
  readFile(createRequire(import.meta.url).resolve('@sqlite.org/sqlite-wasm/sqlite3.wasm'),'base64'),
  worker('server.mjs'),worker('checks.mjs'),
  bundle(file('shell.mjs'),{format:'iife',plugins:[pageParts]})
])
// The page can run only its own code, and cannot send anything to any address.
const policy=["default-src 'none'",`script-src 'sha256-${createHash('sha256').update(shell).digest('base64')}' blob: 'wasm-unsafe-eval'`,
  'worker-src blob:',"style-src 'unsafe-inline' blob:",'img-src data:','font-src data:',"form-action 'none'",'base-uri https://playground.invalid'].join('; ')
const parts={policy,sqlite,server:server.replaceAll('</script','<\\/script'),checks:checks.replaceAll('</script','<\\/script'),shell}
const page=template.replace(/\{\{(\w+)\}\}/g,(_,name)=>parts[name])
await mkdir(folder,{recursive:true})
await writeFile(resolve(folder,'index.html'),page)
console.log(`${resolve(folder,'index.html')} · ${(page.length/1e6).toFixed(1)} MB`)
