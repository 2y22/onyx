// Prototype output of generate.ts
import {User} from './model'
export const mapping = { fields: ["id","email","nickname"] as const }
export const select = 'select id, email, nickname from users'
export const point = 'select id, email, nickname from users where id = $1'
export function hydrate(row: {id:number, email:string, nickname:string|null}) {
  return new User(row.id, row.email, row.nickname)
}
