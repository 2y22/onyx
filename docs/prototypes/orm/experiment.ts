// Throwaway prototype. Only run via run.sh against its new scratch cluster.
import { SQL } from 'bun'
import { strict as check } from 'node:assert'
import { drizzle } from 'drizzle-orm/bun-sql'
import { pgTable, integer, text } from 'drizzle-orm/pg-core'
import { eq, sql } from 'drizzle-orm'
import { MikroORM, EntitySchema } from '@mikro-orm/postgresql'
import { Client } from 'pg'

const url = process.env.DEMO_URL!
const db = new SQL(url, {max: 2})
await db.unsafe(`create table users(id integer primary key, email text unique not null, nickname text);
create table inventory(sku text primary key, stock integer not null);
insert into inventory values ('book', 1);
create table orders(id integer primary key);
create table outbox(id integer primary key);`).simple()

import {User} from "./model"
import {mapping,select,point,hydrate} from "./generated"
class Users {
  constructor(private session:SQL) {}
  async byId(id:number) { return hydrate((await this.session.unsafe(point,[id]))[0]) }
  async matching(filter:Partial<User>) {
    const keys = mapping.fields.filter(k=>filter[k]!==undefined)
    const where = keys.map((k,i)=>k+' is not distinct from $'+(i+1)).join(' and ')
    return (await this.session.unsafe(select+(where?' where '+where:''),keys.map(k=>filter[k]))).map(hydrate)
  }
  async create(user:User) {
    try {
      await this.session`insert into users values (${user.id}, ${user.email}, ${user.nickname})`
      return 'Created'
    } catch (e:any) {
      if (e.constraint === 'users_email_key' && (e.errno==='23505'||e.code==='23505')) return 'EmailTaken'
      throw e
    }
  }
}
const repo = new Users(db)
const email = 'a@example.org'
let ready=0
let release!:()=>void
const barrier = new Promise<void>(resolve=>{release=resolve})
const race = await Promise.all([1,2].map(async id=>{
  const session = await db.reserve()
  try {
    check.equal((await session`select id from users where email=${email}`).length,0)
    if (++ready===2) release()
    await barrier
    return await new Users(session).create(new User(id,email,null))
  } finally { session.release() }
}))
check.deepEqual(race.sort(),['Created','EmailTaken'])
const [only] = await repo.matching({nickname:null,email})
check.equal((await repo.matching({})).length,1)
await check.rejects(repo.create(new User(only.id,'other',null)), (e:any)=>e.constraint==='users_pkey')
only.nickname='local'
check.equal((await repo.byId(only.id)).nickname,null)
console.log('Email race',race,'unrelated constraint preserved, mutation never flushed')
class Inventory {
  constructor(private session:SQL) {}
  async reserve(sku:string) {
    const rows = await this.session`update inventory set stock=stock-1 where sku=${sku} and stock>0 returning stock`
    return rows.length===1
  }
}
class PlaceOrder {
  async execute(session:SQL,id:number,failAt='') {
    if (!await new Inventory(session).reserve('book')) return 'SoldOut'
    if (failAt==='stock') throw Error('stock')
    await session`insert into orders values (${id})`
    await session`insert into outbox values (${id})`
    if (failAt==='outbox') throw Error('outbox')
    return 'Placed'
  }
}
const work = new PlaceOrder()
const place = (id:number, failAt?:string)=>db.begin(tx=>work.execute(tx,id,failAt))
const snapshot = async()=> (await db`select stock, (select count(*)::int from orders) as orders,
 (select count(*)::int from outbox) as messages from inventory`)[0]
for(const stage of ['stock','outbox']){
  await check.rejects(place(1,stage),new RegExp(stage))
  check.deepEqual(await snapshot(),{stock:1,orders:0,messages:0})
  console.log('Rolled back after',stage,await snapshot())
}
check.deepEqual((await Promise.all([place(1),place(2)])).sort(),['Placed','SoldOut'])
check.deepEqual(await snapshot(),{stock:0,orders:1,messages:1})
console.log('Last unit race',await snapshot())

await db`insert into users select n, n::text, case when n%2=0 then 'even' end from generate_series(10,1009) n`
const table = pgTable('users',{id:integer().primaryKey(), email:text().notNull(), nickname:text()})
const builder = drizzle(db)
const prepared = builder.select().from(table).where(eq(table.id,sql.placeholder('id'))).prepare('lookup')
const manual = (r:any)=>new User(r.id,r.email,r.nickname)
const pg = new Client({connectionString:url})
await pg.connect()
const schema = new EntitySchema({class:User, tableName:'users', properties:{
  id:{type:'integer',primary:true},email:{type:'string'},nickname:{type:'string',nullable:true}
}})
const orm = await MikroORM.init({entities:[schema],clientUrl:url,pool:{min:1,max:1}})
const em = orm.em.fork()
const paths:Record<string,(id:number)=>Promise<User>> = {
  bun:async id=>manual((await db`select id, email, nickname from users where id = ${id}`)[0]),
  manual:async id=>manual((await db.unsafe(point,[id]))[0]),
  generated:id=>repo.byId(id),
  drizzle:async id=>manual((await prepared.execute({id}))[0]),
  pg:async id=>manual((await pg.query(point,[id])).rows[0]),
  mikro:async id=>(await em.findOneOrFail(User,{id},{disableIdentityMap:true})),
}
const names = Object.keys(paths)
for(const name of names){
  for(let i=0;i<100;i++){
    const id=10+i
    check.deepEqual(await paths[name](id),new User(id,String(id),id%2?null:'even'))
  }
}
for(let round=0;round<6;round++){
  for(let j=0;j<names.length;j++){
    const name=names[(round+j)%names.length], read=paths[name], times:number[]=[]
    let sum=0
    const start=performance.now()
    for(let id=10;id<=1009;id++){
      const t=performance.now()
      sum+=(await read(id)).id
      times.push((performance.now()-t)*1000)
    }
    const elapsed=performance.now()-start
    check.equal(sum,509500)
    times.sort((a,b)=>a-b)
    console.log(round,name,Math.round(1e6/elapsed),times[499].toFixed(1),times[989].toFixed(1))
  }
}
await orm.close(true)
await pg.end()
await db.close()
