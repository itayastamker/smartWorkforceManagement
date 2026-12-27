// The extension that a commander opens in the Claude app: the bridge and its description, in one .mcpb file (a zip).
import { readFileSync } from 'node:fs'
import { crc32 } from 'node:zlib'

// A zip without compression. The files are small, and this needs no library.
function zip(files) {
  const parts=[],index=[]
  let offset=0
  for(const [name,content] of files){
    const path=Buffer.from(name),data=Buffer.from(content),head=Buffer.alloc(30),entry=Buffer.alloc(46),sum=crc32(data)
    // Version, UTF-8 names, no compression, and 1 January 2026 as the date.
    const common=[[20,2],[0x800,2],[0,2],[0,2],[(2026-1980)<<9|1<<5|1,2],[sum,4],[data.length,4],[data.length,4],[path.length,2],[0,2]]
    const fill=(buffer,at)=>{for(const [value,size] of common)at=buffer.writeUIntLE(value,at,size)}
    head.writeUInt32LE(0x04034b50,0);fill(head,4)
    entry.writeUInt32LE(0x02014b50,0);entry.writeUInt16LE(20,4);fill(entry,6)
    entry.writeUInt32LE(offset,42)
    parts.push(head,path,data)
    index.push(entry,path)
    offset+=head.length+path.length+data.length
  }
  const directory=Buffer.concat(index),end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50,0)
  end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10)
  end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16)
  return Buffer.concat([...parts,directory,end])
}

const bridge=readFileSync(new URL('./assistant-bridge.mjs',import.meta.url))
export function assistantPackage(site) {
  const manifest={
    manifest_version:'0.3',name:'smart-workforce',display_name:'מערכת ניהול כוח אדם',version:'1.0.0',
    description:'שאלות על הלוח והעומסים, והכנת שינויים שמחכים לאישור המפקד באתר.',
    author:{name:'Smart Workforce Management'},
    server:{type:'node',entry_point:'server/index.mjs',mcp_config:{command:'node',args:['${__dirname}/server/index.mjs'],
      env:{WORKFORCE_URL:'${user_config.site}',WORKFORCE_KEY:'${user_config.key}'}}},
    tools_generated:true,
    compatibility:{platforms:['win32','darwin','linux'],runtimes:{node:'>=18.0.0'}},
    user_config:{
      key:{type:'string',title:'מפתח חיבור',description:'המפתח מהמסך ״עוזר AI״ באתר. הוא מוצג שם פעם אחת.',sensitive:true,required:true},
      site:{type:'string',title:'כתובת האתר',description:'בדרך כלל אין צורך לשנות.',default:site,required:true}
    }
  }
  return zip([['manifest.json',JSON.stringify(manifest,null,2)],['server/index.mjs',bridge]])
}
