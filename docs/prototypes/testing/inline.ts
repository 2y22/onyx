// A · Arrange beside the assertion
import { test, expect } from "bun:test"
import { Sandbox, UsersModule, BillingModule, FakeBilling, Shop, Welcome, Inbox } from "./model"

test("welcome", () => {
  using inbox = new Inbox()
  new Welcome(inbox).run("a@example.org")
  expect(inbox.messages).toHaveLength(1)
})

test("users and required dependencies", async () => {
  using inbox = new Inbox()
  await using app = await Sandbox.for(UsersModule)
    .provide(UsersModule.mail, inbox)
    .start()
  const result = await app.client.users.createUser({email:"a@example.org"})
  expect(result.status).toBe(201)
  if (result.status === 201) expect(result.body.id).toBeDefined()
  const invalid = new Request("http://test/users", {
    method:"POST", headers:{"content-type":"application/json"}, body:"{"
  })
  expect((await app.raw(invalid)).status).toBe(400)
})

for (const email of ["a@example.org", "b@example.org"]) {
  test.concurrent(email, async () => {
    await using app = await Sandbox.for(Shop)
      .replace(UsersModule.mail, Inbox)
      .swap(BillingModule, FakeBilling)
      .start()
    app.jobs.failNext("welcome")
    await app.client.users.createUser({email})
    await app.jobs.drainReady()
    expect(app.jobs.attempts("welcome")).toBe(1)
    app.clock.advanceBy(1000)
    await app.jobs.drainReady()
    expect(app.jobs.attempts("welcome")).toBe(2)
  })
}

// Invalid · the test owns instances, but Scoped services belong to Operations
Sandbox.for(UsersModule).provide(UsersModule.welcome, new Welcome(new Inbox()))
