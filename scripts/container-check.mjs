// Builds the image and uses it as a hosting service would: node scripts/container-check.mjs
// It needs Docker. The image, the container and the volume have names of their own and are removed at the end.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import http from 'node:http'

const name='workforce-check-'+process.pid,volume=name+'-data',address='https://workforce.example.test'
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',stdio:['ignore','pipe','inherit']}).trim()
const quiet=(...args)=>{try{docker(...args)}catch{ /* Nothing to remove. */ }}
const run=()=>docker('run','--detach','--name',name,'--publish','127.0.0.1::3014','--volume',volume+':/data','--env','ACCOUNT_PUBLIC_ORIGIN='+address,name)

// Hosts pass on the public name of the site, which fetch does not let a program choose.
function ask(path,{cookie='',form}={}) {
  const port=Number(docker('port',name,'3014/tcp').split(':').at(-1)),body=form&&String(new URLSearchParams(form))
  return new Promise((resolve,reject)=>{
    const headers={host:new URL(address).host,cookie,...form?{origin:address,'content-type':'application/x-www-form-urlencoded','content-length':Buffer.byteLength(body)}:{}}
    http.request({host:'127.0.0.1',port,path,method:form?'POST':'GET',headers},async response=>{
      let text=''
      for await(const part of response.setEncoding('utf8'))text+=part
      resolve({status:response.statusCode,headers:response.headers,text})
    }).on('error',reject).end(body)
  })
}
async function ready() {
  for(let tries=0;tries<60;tries++){
    if((await ask('/healthz').catch(()=>null))?.text==='ok')return
    await new Promise(resolve=>setTimeout(resolve,500))
  }
  throw Error('The container did not become ready:\n'+docker('logs',name))
}
const step=text=>console.log('✓ '+text)

try{
  docker('build','--tag',name,'.')
  step('the image is built')
  run()
  await ready()
  step('the server starts and its database answers')

  const files=docker('exec',name,'ls','-A','/app','/app/src')
  assert.doesNotMatch(files,/sqlite$|\.env|\.git$|tests|docs/m)
  // The process gives up its rights before it opens the site.
  assert.match(docker('exec',name,'cat','/proc/1/status'),/^Uid:\s+1000\s+1000\s+1000\s+1000$/m)
  step('it runs without administrator rights and holds only the program')

  const page=await ask('/login')
  assert.equal(page.status,200)
  assert.ok(page.headers['strict-transport-security'])
  const made=await ask('/register',{form:{username:'checker',firstName:'Test',lastName:'Person',email:'checker@example.test',teamName:'Reception',password:'synthetic-check-pass',samples:'1'}})
  assert.equal(made.status,303,made.text.slice(0,500))
  const [cookie]=made.headers['set-cookie'][0].split(';')
  assert.match(made.headers['set-cookie'][0],/; Secure/)
  assert.equal((await ask('/overview',{cookie})).status,200)
  step('someone can open a workspace and sign in')

  const before=Date.now()
  docker('stop','--time','20',name)
  assert.equal(docker('inspect','--format','{{.State.ExitCode}}',name),'0')
  assert.ok(Date.now()-before<15000)
  step('it stops in order when the host asks')
  docker('rm',name)
  run()
  await ready()
  assert.equal((await ask('/overview',{cookie})).status,200)
  step('a new container on the same volume keeps the data')
}finally{
  quiet('rm','--force',name)
  quiet('volume','rm',volume)
  quiet('image','rm',name)
}
