import {generate,train,traffic,variants} from './generate'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
const dir=mkdtempSync(join(tmpdir(),'onyx-disposable-'))
const profile=train()
const compiler=new Bun.Transpiler({loader:'ts',target:'bun'})
const build=(mode:string,audit=false)=>compiler.transformSync(generate(mode,profile,audit))
const path=(mode:string)=>join(dir,mode+'.mjs')
const auditRows={}
assert.equal(generate('profile',{...profile,fingerprint:'stale'}),generate('ordinary'))
assert.equal(generate('profile',{...profile,counts:[-1]}),generate('ordinary'))
try{
for(const mode of variants){
  for(const audit of [true,false]){
    const file=path(mode+(audit?'Audit':''))
    const code=build(mode,audit)
    assert.equal(code,build(mode,audit))
    await Bun.write(file,code)
    const {launch,stats}=await import(file)
    for(const alt of [false,true]){
      const a=launch(alt)
      assert.equal(a.repo.constructor.name,alt?'Alternative':'Repository')
      assert.equal(a.hello(0),'Hello, World!')
      for(let i=0;i<1000;i++){
        const email=i+'@test'
        const input=JSON.stringify({email})
        assert.equal(a.users[i]('{}'),JSON.stringify({status:400,field:'email',reason:'format',route:i}))
        assert.equal(a.users[i](input),JSON.stringify({status:201,email}))
        assert.equal(a.repo.rows.has(email),true)
        assert.equal(a.users[i](input),'{"status":409}')
      }
      assert.deepEqual(await Promise.all([0,1,2,-1,-2].map(x=>a.commerce(x).catch(e=>e.message))),[403,2,3,'cancel','failure'])
    }
    if(audit){
      assert.deepEqual(stats,{calls:4010,lookups:mode==='lookup'?4010:0,wrappers:mode==='wrapper'?6012:0,scopes:8,reads:mode==='local'?8:16,finished:10,disposed:8,hooks:10})
      auditRows[mode]={...stats}
    }
    for(const shifted of [true,false]){
      const a=launch()
      for(const t of traffic(789,shifted))assert.equal(JSON.parse(a.users[t.route](t.body)).status,t.status)
    }
  }
  console.log('Parity passed',mode)
}
let state=113
const rows=[]
for(let block=0;block<12;block++){
  const order=[...variants]
  for(let i=order.length-1;i>0;i--){
    state=(Math.imul(state,1664525)+1013904223)>>>0
    const j=Math.floor(state/2**32*(i+1))
    ;[order[i],order[j]]=[order[j],order[i]]
  }
  for(const mode of order){
    const start=performance.now()
    const code=build(mode)
    const buildMs=performance.now()-start
    assert.equal(code,await Bun.file(path(mode)).text())
    const proc=Bun.spawnSync([process.execPath,'worker.ts',path(mode),String(1000+block)],{stderr:'inherit'})
    assert.equal(proc.exitCode,0)
    rows.push({block,mode,buildMs,bytes:Buffer.byteLength(code),...JSON.parse(proc.stdout.toString())})
  }
  console.log('Block',block+1)
}
await Bun.write('results.json',JSON.stringify({bun:Bun.version,cpu:require('os').cpus()[0].model,profile,auditRows,rows},null,2))
}finally{rmSync(dir,{recursive:true,force:true})}
