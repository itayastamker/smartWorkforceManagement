// The styles, fonts and scripts of the pages. They are read once, when the server starts.
import { readFile } from 'node:fs/promises'

const file=name=>readFile(new URL('../'+name,import.meta.url))
const forever={'Content-Type':'font/woff2','Cache-Control':'public, max-age=31536000, immutable'}
const script={'Content-Type':'text/javascript; charset=utf-8'}
const assets=new Map([
  ['/account.css',{headers:{'Content-Type':'text/css; charset=utf-8'},content:await file('account.css')}],
  ...await Promise.all(['theme.mjs','workspace-pickers.mjs','date-time-input.mjs'].map(async name=>['/'+name,{headers:script,content:await file(name)}])),
  ...await Promise.all(['hebrew','latin'].flatMap(set=>[400,500,600,700].map(async weight=>{
    const name=`fonts/plex-${set}-${weight}.woff2`
    return ['/'+name,{headers:forever,content:await file(name)}]
  })))
])
// Answers when the path is one of these files, and says whether it was.
export function serveAsset(path,res) {
  const asset=assets.get(path)
  if(asset)res.writeHead(200,asset.headers).end(asset.content)
  return Boolean(asset)
}
