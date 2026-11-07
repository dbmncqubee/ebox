// Команди сервера:
//   node src/cli.js grant-lifetime <логін>   — безстроковий повний доступ без оплати
//   node src/cli.js revoke-lifetime <логін>  — забрати його (дані лишаються)
//   node src/cli.js billing-renew             — автопродовження підписок (запускати щодня)
import { db, migrate } from "./db.js";
import { grantLifetime, revokeLifetime, renewDue } from "./services/billing/service.js";

const [cmd, arg] = process.argv.slice(2);
await migrate();
async function userByLogin(login) {
  const u = await db("users").where({ username: String(login || "").replace(/^@/, "").toLowerCase() }).first();
  if (!u) { console.error(`Користувача @${String(login).replace(/^@/, "")} не знайдено.`); process.exit(1); }
  return u;
}
try {
  if (cmd === "grant-lifetime") {
    const u = await userByLogin(arg);
    await grantLifetime(u.id);
    console.log(`Готово: @${u.username} — безстроковий повний доступ.`);
  } else if (cmd === "revoke-lifetime") {
    const u = await userByLogin(arg);
    console.log((await revokeLifetime(u.id)) ? `Забрано: @${u.username}.` : `У @${u.username} немає безстрокового доступу.`);
  } else if (cmd === "billing-renew") {
    console.log(await renewDue());
  } else {
    console.log("Команди: grant-lifetime <логін> | revoke-lifetime <логін> | billing-renew");
  }
} finally {
  await db.destroy();
}
