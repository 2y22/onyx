// Throwaway editor model. Declared APIs have no runtime.
export abstract class Mailer { abstract send(email: string): void }
export class Inbox extends Mailer {
  messages: string[] = []
  send(email: string) { this.messages.push(email) }
  [Symbol.dispose]() { this.messages.length = 0 }
}
export class Welcome {
  constructor(private mail: Mailer) {}
  run(email: string) { this.mail.send(email) }
}
export class Binding<T, L extends string = "Singleton"> {
  declare private contract: T
  constructor(readonly name: string, readonly lifetime?: L) {}
}
export class UsersModule {
  static readonly mail = new Binding<Mailer>("Users.mail")
  static readonly welcome = new Binding<Welcome,"Scoped">("Users.welcome", "Scoped")
}
export class BillingModule { declare charge: (amount: number) => void }
export class FakeBilling extends BillingModule { charge = () => {} }
export class Shop { declare shop: true }

type Class<T> = new () => T
export declare class Replace {
  static binding<T,L extends string>(ref: Binding<T,L>, impl: Class<NoInfer<T>>): Replace
  static instance<T>(ref: Binding<T,"Singleton">, value: NoInfer<T>): Replace
  static module<T>(target: Class<T>, impl: Class<NoInfer<T>>): Replace
}
export declare class Sandbox {
  static for(root: Class<unknown>): Sandbox
  replace<T,L extends string>(ref: Binding<T,L>, impl: Class<NoInfer<T>>): this
  provide<T>(ref: Binding<T,"Singleton">, value: NoInfer<T>): this
  swap<T>(target: Class<T>, impl: Class<NoInfer<T>>): this
  start(): Promise<App>

}
export declare class Fixture {
  readonly root: Class<unknown>
  readonly substitutions: readonly Replace[]
  start(): Promise<App>
}
type Outcome = {status:201, body:{id:string}} | {status:409|422, problem:{title:string}}
declare class App implements AsyncDisposable {
  client: {users:{createUser(body:{email:string}):Promise<Outcome>}}
  raw(request: Request): Promise<Response>
  jobs: {failNext(name:"welcome"):void, drainReady():Promise<void>, attempts(name:"welcome"):number}
  clock: {advanceBy(ms:number):void}
  [Symbol.asyncDispose](): Promise<void>
}
