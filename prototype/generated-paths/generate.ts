// Disposable prototype. Input is a fixed miniature Plan, not an application parser.
export const variants = ['ordinary','lookup','pipeline','wrapper','local','profile','reversed']
export function traffic(seed:number, shift=false) {
  function random(n:number) {
    seed = (Math.imul(seed,1664525)+1013904223)>>>0
    return Math.floor(seed/2**32*n)
  }
  return Array.from({length:10000},(_,i)=>{
    const r=random(100), invalid=r<(shift?60:5), duplicate=r>=90
    const route=random(10)<9 ? random(10)+(shift?990:0) : random(shift?1000:999)
    const email=invalid?'bad':duplicate?'taken@test':i+'@test'
    return {route, body:JSON.stringify({email,password:'hidden'}), status:invalid?400:duplicate?409:201}
  })
}
const fingerprint = Bun.SHA256.hash('v1|1000|'+Bun.version+process.arch+process.platform+await Bun.file(import.meta.path).text(),'hex')
export function train(){
  const counts=Array(1000).fill(0)
  for(const t of traffic(23)) if(t.status===400)counts[t.route]++
  return {fingerprint,counts}
}
export function generate(mode:string,p?:ReturnType<typeof train>,audit=false){
  const hot = new Set<number>()
  if(['profile','reversed'].includes(mode) && p?.fingerprint===fingerprint && p.counts.length===1000 && p.counts.every(x=>Number.isSafeInteger(x)&&x>=0)){
    for(const i of p.counts.map((_,i)=>i).sort((a,b)=>p.counts[b]-p.counts[a]||a-b).slice(0,10))
      if(p.counts[i]>0) hot.add(mode==='profile'?i:999-i)
  }
  const get=(name:string)=>mode==='lookup'?`registry.get("${name}")`:name
  const start=(name:string)=>`
    ${mode==='wrapper'?'const ctx={input:x}; x=ctx.input;'+(audit?'stats.wrappers++;':''):''}
    ${mode==='pipeline'?`for(const hook of stages.${name}){const early=hook(x);if(early)return early}`:name==='commerce'?'const early=security(x);if(early)return early;':''}`
  const invalid='return JSON.stringify({status:400,field:"email",reason:"format",route:id})'
  return `
  export const stats={calls:0,lookups:0,wrappers:0,scopes:0,reads:0,finished:0,disposed:0,hooks:0}
  class Hello { value="Hello, World!"; handle(){${audit?'stats.calls++;':''}return this.value} }
  class Repository {
    rows=new Map([["taken@test",0]])
    insert(email){if(this.rows.has(email))return null;this.rows.set(email,1);return {email,password:"hidden"}}
  }
  class Alternative extends Repository {}
  class Users {constructor(private repo:Repository){} create(email){return this.repo.insert(email)}}
  class Create {constructor(private service:Users){} handle(email){${audit?'stats.calls++;':''}return this.service.create(email)}}
  class Inventory {active=true; reserve(){if(!this.active)throw Error('disposed');return 1}
    dispose(){if(!this.active)throw Error('twice');this.active=false;${audit?'stats.disposed++;':''}}}
  class Catalog {constructor(public inventory:Inventory){}}
  class Orders {constructor(public inventory:Inventory,public catalog:Catalog){}
    async handle(x){${audit?'stats.calls++;':''}await Promise.resolve()
      if(this.inventory!==this.catalog.inventory)throw Error('identity')
      if(x===-1)throw Error('cancel')
      if(x===-2)throw Error('failure')
      return this.inventory.reserve()+x}}
  function security(x){${audit?'stats.hooks++;':''}if(x===0)return 403}
  const stages={hello:[],user:[],commerce:[security]}
  function bad(id){${invalid}}
  export function launch(alternative=false){
    const repo=alternative?new Alternative():new Repository()
    const hello=new Hello(),create=new Create(new Users(repo)),orders=Orders
    ${mode==='lookup'?`const entries=new Map(Object.entries({hello,create,orders}))
      const registry={get(k){${audit?'stats.lookups++;':''}return entries.get(k)}}`:''}
    return {
      repo,
      hello(x){${start('hello')}return ${get('hello')}.handle()},
      users:[${Array.from({length:1000},(_,id)=>`function route${id}(x:string){
        ${start('user')}
        const id=${id}, {email}=JSON.parse(x)
        if(typeof email!=="string"||!email.includes("@")){${hot.has(id)?invalid:'return bad(id)'}}
        const user=${get('create')}.handle(email)
        return user?JSON.stringify({status:201,email:user.email}):'{"status":409}'
      }`).join(',')}],
      async commerce(x){
        try{
          ${start('commerce')}
          const scope=new Map()
          function resolve(){
            ${audit?'stats.reads++;':''}
            if(!scope.has(Inventory)){${audit?'stats.scopes++;':''}scope.set(Inventory,new Inventory())}
            return scope.get(Inventory)
          }
          const first=resolve()
          try{
            const catalog=new Catalog(first)
            return await new (${get('orders')})(${mode==='local'?'first':'resolve()'},catalog).handle(x)
          }finally{first.dispose()}
        }finally{${audit?'stats.finished++;':''}}
      }
    }
  }`
}
