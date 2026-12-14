import data from './results.json'
const metrics=['hello','user','shifted','commerce']
const modes=['ordinary','lookup','pipeline','wrapper','local','profile','reversed']
const samples=modes.map(m=>data.rows.filter(r=>r.mode===m))
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length
const median=a=>{a.sort((x,y)=>x-y);return (a[5]+a[6])/2}
const estimates=samples.slice(1).flatMap(group=>metrics.map(k=>{
 const d=group.map((r,i)=>Math.log(r[k]/samples[0][i][k]))
 const avg=mean(d), se=Math.sqrt(mean(d.map(x=>(x-avg)**2))/(d.length-1))
 return {d,avg,se}
}))
let seed=317
const maxima=Array.from({length:10000},()=>{
 const ix=Array.from({length:12},()=>Math.floor(((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32)*12))
 return Math.max(...estimates.map(({d,avg,se})=>Math.abs(mean(ix.map(i=>d[i]))-avg)/se))
}).sort((a,b)=>a-b)
const q=maxima[9499]
const pct=x=>+(100*Math.expm1(x)).toFixed(1)
const report=samples.map((group,i)=>({
 name:['Ordinary','Registry lookup','Stage loop','Extra wrapper','Scoped local','Profile','Reversed'][i],
 build:+median(group.map(r=>r.buildMs)).toFixed(2),init:+median(group.map(r=>r.init)).toFixed(2),bytes:group[0].bytes,
 effects:metrics.map((k,j)=>{
 if(!i)return Math.round(mean(group.map(r=>r[k])))
 const {avg,se}=estimates[(i-1)*4+j]
 return [pct(avg),pct(avg-q*se),pct(avg+q*se)]
 })
}))
console.log(JSON.stringify(report))
await Bun.write('report.html',(await Bun.file('template.html').text()).replace('/*DATA*/',JSON.stringify(report)))
