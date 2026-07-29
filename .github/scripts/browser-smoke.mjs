// Drive browser-smoke.html in headless Chromium and fail the job if the
// browser build does not run. Exists because the psign font embed has no
// static check: a wrong embed path only shows up as a runtime failure.
import { chromium } from "playwright";

// psign -h 64 "RADIANCE WASM" is deterministic. This digest is shared by the
// native build, the NODERAWFS wasm build and the browser build, so it doubles
// as a check that the embedded font is byte-identical to the one on disk --
// a wrong or truncated embed changes the glyphs and therefore the pixels.
const EXPECTED_RESOLUTION = "-Y 64 +X 497";
const EXPECTED_PAYLOAD_SHA256 =
  "bbe4c1d49e1d92ea66119e1458afd680c2ef29796ca761e529b72c7289fde8b1";

const browser = await chromium.launch();
const page = await browser.newPage();
page.on("pageerror", (e) => console.error("PAGEERROR:", e.message));

await page.goto("http://127.0.0.1:8731/index.html");
await page
  .waitForFunction(() => window.__smoke !== undefined, null, { timeout: 120000 })
  .catch(() => {});

console.log(await page.evaluate(() => document.getElementById("log").textContent));
const r = await page.evaluate(() => window.__smoke);
await browser.close();

const fail = (msg) => {
  console.error(`::error::${msg}`);
  process.exitCode = 1;
};

if (!r || !r.ok) {
  fail("psign did not run in the browser build");
  if (r && r.error) fail(r.error);
  process.exit(1);
}
if (r.resolution !== EXPECTED_RESOLUTION) {
  fail(`resolution was "${r.resolution}", expected "${EXPECTED_RESOLUTION}"`);
}
if (r.payloadSha256 !== EXPECTED_PAYLOAD_SHA256) {
  fail(
    `payload sha256 was ${r.payloadSha256}, expected ${EXPECTED_PAYLOAD_SHA256} -- ` +
      "the embedded font may differ from resources/fonts/helvet.fnt",
  );
}
if (process.exitCode) process.exit(1);

console.log(`browser build OK: ${r.resolution}, payload ${r.payloadBytes} bytes, digest matches native`);
