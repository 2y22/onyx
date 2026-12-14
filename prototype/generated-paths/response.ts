// Post-hoc sensitivity check only. Force Response construction in both paths.
import {generate} from './generate'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
if(Bun.argv[2]){
 const app=(await import(Bun.argv[2])).launch()
 const a=app.hello(0),b=app.hello(1)
 assert.notEqual(a,b)
 assert.equal(await a.text(),'Hello, World!')
 assert.equal(await b.text(),'Hello, World!')
 let sum=0
 for(const duration of [100,200]){
   const t=performance.now()
   let n=0
   do{
     for(let i=0;i<1000;i++)sum+=app.hello(i).status
     n+=1000
   }while(performance.now()-t<duration)
   if(duration===200) console.log(n*1000/(performance.now()-t))
 }
 assert(sum>0)
}else{
 const dir=mkdtempSync(join(tmpdir(),'onyx-response-'))
 const rows=[]
 try{
 for(const mode of ['ordinary','pipeline']){
   const ts=generate(mode).replace('return this.value','return new Response(this.value)')
   await Bun.write(join(dir,mode+'.mjs'),new Bun.Transpiler({loader:'ts',target:'bun'}).transformSync(ts))
 }
 for(const first of [0,1,1,0,1,0,0,1,0,1,1,0]){
   const row={}
   for(const mode of first?['pipeline','ordinary']:['ordinary','pipeline']){
     const proc=Bun.spawnSync([process.execPath,'response.ts',join(dir,mode+'.mjs')],{stderr:'inherit'})
     assert.equal(proc.exitCode,0)
     row[mode]=Number(proc.stdout.toString())
   }
   rows.push(row)
 }
 await Bun.write('response.json',JSON.stringify(rows,null,2))
 const effects=rows.map(r=>100*(r.pipeline/r.ordinary-1)).sort((a,b)=>a-b)
 console.log(effects,'median',(effects[5]+effects[6])/2)
 }finally{rmSync(dir,{recursive:true,force:true})}
}
