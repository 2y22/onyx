import {traffic} from './generate'
const [file,seed]=Bun.argv.slice(2)
const normal=traffic(+seed),shifted=traffic(+seed+100000,true)
const now=()=>performance.now()
const before=now()
const {launch}=await import(file)
const app=launch()
const init=now()-before
let sum=0
function batch(name:string){
  if(name==='hello'){
    for(let i=0;i<10000;i++)sum+=app.hello(i).length
  } else {
    app.repo.rows.clear()
    app.repo.rows.set('taken@test',0)
    for(const t of name==='user'?normal:shifted)sum+=app.users[t.route](t.body).length
  }
}
async function commerce(){
  for(let i=0;i<10000;i++)sum+=await app.commerce(i%10)
}
const row={init}
for(const name of ['hello','user','shifted','commerce']){
  for(const duration of [65,120]){
    let n=0
    const start=now()
    do{
      if(name==='commerce')await commerce()
      else batch(name)
      n+=10000
    }while(now()-start<duration)
    row[name]=n*1000/(now()-start)
  }
}
console.log(JSON.stringify({...row,sum}))
