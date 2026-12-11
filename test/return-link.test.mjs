// Return link + Telegram link behaviour. Fetch is mocked; no real order is placed.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const html = readFileSync(join(root, "index.html"), "utf8");
const js = readFileSync(join(root, "app.js"), "utf8");
const page = html.replace('<script src="app.js"></script>', () => "<script>\n" + js + "\n</script>");
const cfg = { enabled: true, methods: { crypto: true, whop: true }, products: { sub30: { usd: 80, days: 30, methods: ["crypto", "whop"] } } };
const TOK = "a".repeat(48), SG = "b".repeat(32);
const settle = () => new Promise((r) => setTimeout(r, 40));

async function boot(url, { order, storage } = {}) {
  const posts = [], gets = [];
  const dom = new JSDOM(page, {
    url, runScripts: "dangerously", pretendToBeVisual: true,
    beforeParse(w) {
      for (const [k, v] of Object.entries(storage || {})) w.localStorage.setItem(k, v);
      w.fetch = (u, init) => {
        u = String(u);
        if (u.includes("/config")) return Promise.resolve({ status: 200, json: async () => cfg });
        if (u.includes("/order") && init && init.method === "POST") { posts.push(JSON.parse(init.body)); return Promise.resolve({ status: 200, json: async () => ({ status: "ok", id: 5, token: TOK, pay_url: "https://pay.example.test/#pay" }) }); }
        if (u.includes("/order")) { gets.push(u); return Promise.resolve({ status: 200, json: async () => order || { status: "pending" } }); }
        return Promise.resolve({ status: 404, json: async () => ({}) });
      };
    },
  });
  await settle();
  return { doc: dom.window.document, win: dom.window, posts, gets };
}

test("return link with token polls the order in a fresh browser and strips the token from the URL", async () => {
  const { doc, win, gets } = await boot("https://pay.example.test/?o=7&t=" + TOK + "&lang=en", { order: { status: "paid", product: "sub30", usd: 80, key: "ISP-AAAA-BBBB-CCCC", bot_link: "https://t.me/iSpectrumAccessBot?start=key_ISP-AAAA-BBBB-CCCC" } });
  assert.ok(gets.some((u) => u.includes("id=7") && u.includes("t=" + TOK)));
  assert.match(doc.querySelector("#st_body").textContent, /ISP-AAAA-BBBB-CCCC/);
  assert.ok(doc.querySelector('#st_body a[href^="https://t.me/iSpectrumAccessBot?start=key_"]'));
  assert.doesNotMatch(win.location.search, /t=/);
  assert.match(win.location.search, /o=7/);
  assert.equal(JSON.parse(win.localStorage.getItem("isp_orders"))[0].token, TOK);
});

test("an order id without any token in this browser explains what to do", async () => {
  const { doc, gets } = await boot("https://pay.example.test/?o=9&lang=ru");
  assert.equal(gets.length, 0);
  assert.match(doc.querySelector("#st_body").textContent, /Не удалось найти этот заказ/);
});

test("bad token format is ignored", async () => {
  const { gets } = await boot("https://pay.example.test/?o=7&t=nothex");
  assert.equal(gets.length, 0);
});

test("signed Telegram link is sent with the order and announced; garbage is ignored", async () => {
  const { doc, posts } = await boot("https://pay.example.test/?tg=12345678&sg=" + SG + "&lang=en");
  assert.equal(doc.querySelector("#tglink").hidden, false);
  doc.querySelector("[data-buy=sub30][data-method=crypto]").click();
  await settle();
  assert.deepEqual(posts, [{ product: "sub30", method: "crypto", lang: "en", tg: "12345678", sg: SG }]);
  const bad = await boot("https://pay.example.test/?tg=abc&sg=zz");
  assert.equal(bad.doc.querySelector("#tglink").hidden, true);
  bad.doc.querySelector("[data-buy=sub30][data-method=crypto]").click();
  await settle();
  assert.deepEqual(bad.posts, [{ product: "sub30", method: "crypto", lang: "en" }]);
});

test("auto-activated order shows the activation message, not the key", async () => {
  const { doc } = await boot("https://pay.example.test/?o=7&t=" + TOK, { order: { status: "paid", product: "sub30", usd: 80, linked: true, activated: true, key: "ISP-AAAA-BBBB-CCCC" } });
  assert.match(doc.querySelector("#st_body").textContent, /activated in @iSpectrumAccessBot/);
  assert.doesNotMatch(doc.querySelector("#st_body").textContent, /ISP-AAAA/);
});

test("pay hint is shown in both languages", async () => {
  const en = await boot("https://pay.example.test/?lang=en");
  assert.match(en.doc.body.textContent, /tap the button on the payment page/);
  const ru = await boot("https://pay.example.test/?lang=ru");
  assert.match(ru.doc.body.textContent, /нажмите кнопку на странице оплаты/);
});
