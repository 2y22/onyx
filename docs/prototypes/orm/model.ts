export class User {
  constructor(readonly id:number, readonly email:string, public nickname:string|null) {}
}
export class UserMap {
  readonly entity = User
  readonly table = 'users'
  readonly key = 'id'
}
export const mappings = [new UserMap()]
