// Headless browser test of the built static site against a local hardhat FHEVM node.
// Prerequisites (repo root): npm run chain, npx hardhat deploy --network localhost, and in web/:
//   npm run dev-relayer, then build with NEXT_PUBLIC_NETWORK=local NEXT_PUBLIC_WHOT_ADDRESS=<addr>.
//   CHROME=/usr/bin/google-chrome npm run test:e2e
import { createServer } from "node:http";
import { readFile, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const root = join(fileURLToPath(new URL("..", import.meta.url)), "out");
const shots = join(fileURLToPath(new URL("..", import.meta.url)), "e2e-shots");
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".txt": "text/plain",
  ".json": "application/json",
};

const server = createServer(async (req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname));
  if (p.endsWith("/")) p += "index.html";
  const file = join(root, p);
  if (!file.startsWith(root) || !existsSync(file)) return void res.writeHead(404).end("not found");
  res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(await readFile(file));
});
await new Promise((r) => server.listen(3100, "127.0.0.1", r));
await mkdir(shots, { recursive: true });

const log = (m) => console.log(`e2e: ${m}`);
const fail = (m) => {
  throw new Error(`E2E FAIL: ${m}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
  headless: true,
  args: ["--no-sandbox", "--disable-gpu"],
});
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.setViewport({ width: 1280, height: 900 });

  // Landing page content
  await page.goto("http://127.0.0.1:3100/?acct=1", { waitUntil: "networkidle0" });
  const landing = await page.evaluate(() => document.body.innerText);
  for (const t of ["Hidden (encrypted)", "Public (on chain)", "How a round works"])
    if (!landing.includes(t)) fail(`landing missing "${t}"`);
  await page.screenshot({ path: join(shots, "landing.png") });
  log("landing renders hidden vs public explanation");

  // Mobile landing
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.screenshot({ path: join(shots, "landing-mobile.png") });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  if (overflow) fail("landing overflows horizontally on mobile");
  await page.setViewport({ width: 1280, height: 900 });

  // Lobby, solo game
  await page.goto("http://127.0.0.1:3100/?acct=1#/lobby", { waitUntil: "networkidle0" });
  await page.waitForFunction(() => document.body.innerText.includes("Play the bot"), { timeout: 15000 });
  await page.screenshot({ path: join(shots, "lobby.png") });
  await page.evaluate(() =>
    [...document.querySelectorAll("button")].find((b) => b.innerText.includes("Start solo game")).click(),
  );
  await page.waitForFunction(() => location.hash.startsWith("#/game/"), { timeout: 60000 });
  log(`game created: ${await page.evaluate(() => location.hash)}`);

  // Setup progress bar
  await page.waitForSelector(".progress", { timeout: 30000 });
  await page.screenshot({ path: join(shots, "setup.png") });
  log("setup progress bar visible");
  await page.waitForSelector(".felt", { timeout: 240000 });
  log("table ready after setup");

  // Play until the result dialog appears.
  const deadline = Date.now() + 10 * 60 * 1000;
  let plays = 0;
  let draws = 0;
  let shotTable = false;
  while (Date.now() < deadline) {
    if (await page.$(".result")) break;
    const state = await page.evaluate(() => {
      const banner = document.querySelector(".turn-banner")?.textContent ?? "";
      const busy = !!document.querySelector(".toast-busy");
      const err = document.querySelector(".toast-error")?.textContent ?? "";
      const legal = document.querySelectorAll(".hand .card-click").length;
      const market = !!document.querySelector(".market-ready");
      const finish = [...document.querySelectorAll("button")].some((b) => b.innerText.includes("Finish my move"));
      const picker = !!document.querySelector(".modal .shape-btn");
      return { banner, busy, err, legal, market, finish, picker };
    });
    if (state.err) fail(`UI error: ${state.err}`);
    if (state.picker) {
      await page.click(".modal .shape-btn");
      continue;
    }
    if (!state.busy && state.banner.startsWith("Your turn")) {
      if (!shotTable) {
        await page.screenshot({ path: join(shots, "table.png") });
        shotTable = true;
      }
      if (state.legal > 0) {
        await page.click(".hand .card-click");
        plays++;
      } else if (state.market) {
        await page.click(".market-ready");
        draws++;
      }
    } else if (!state.busy && state.finish) {
      await page.evaluate(() =>
        [...document.querySelectorAll("button")].find((b) => b.innerText.includes("Finish my move")).click(),
      );
    }
    await sleep(1200);
  }
  if (!(await page.$(".result"))) fail("game did not finish in time");
  const result = await page.evaluate(() => document.querySelector(".result h2").textContent);
  await page.screenshot({ path: join(shots, "result.png") });
  log(`result dialog: "${result}" after ${plays} plays and ${draws} market draws by the player`);

  await page.setViewport({ width: 390, height: 844, isMobile: true });
  await page.screenshot({ path: join(shots, "table-mobile.png") });
  if (errors.length) fail(`page errors: ${errors.slice(0, 2).join(" | ")}`);
  log("passed");
} finally {
  await browser.close();
  server.close();
}
