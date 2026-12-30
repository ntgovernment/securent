import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Window } from "happy-dom";
import {
  findWarningRecord, initializeAutomaticWarningAccordions, mappedWarningsEndpointForHost,
  normalizeReleaseUrl, prepareWarningContent,
} from "./warning-accordion-auto.mjs";

const releaseUrl = "https://createsend.com/t/t-release-1/t";
const record = {
  WebVersionURL: "http://createsend.com/t/t-release-1/",
  emergencyType: "storm",
  warningLevel: "decreasing_threat",
  location: ["Parts of Daly District", "Arnhem District"],
  blurb: "Warning details",
};

test("the built accordion feed dependency is available for the Git bridge", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const chunk = path.join("dist", "SecureNT_files", "feeds.js");
  const entry = await readFile(path.join(root, "dist", "warning-accordion-auto.js"), "utf8");
  assert.match(entry, /["']\.\/SecureNT_files\/feeds\.js["']/);
  await access(path.join(root, chunk));

  const result = spawnSync("git", ["check-ignore", "--no-index", "--quiet", "--", chunk], { cwd: root });
  assert.ifError(result.error);
  assert.equal(result.status, 1, "The feed dependency must not be ignored by Git");
});

function accordionMarkup(options, url = releaseUrl) {
  return `<details class="warning-accordion warning-level-advice"
      data-options="${options}" data-media-release="${url}">
    <summary>
      <img class="warning-accordion__icon" src="https://securent.nt.gov.au/assets/storm-watch_act.webp" alt="">
      <span class="warning-accordion__content">
        <strong class="warning-accordion__title"><span class="warning-accordion__level warning-accordion__level--advice">advice</span></strong>
        <span class="warning-accordion__locations"><span class="warning-accordion__location"><span>Manual place</span></span></span>
      </span>
      <span class="warning-accordion__toggle"></span>
    </summary>
    <div class="warning-accordion__body">
      <div class="wysiwyg_123"><p>Manual body</p></div>
      <a href="https://example.com/manual">More information →</a>
    </div>
  </details>`;
}

async function withWindow(markup, check) {
  const window = new Window();
  try {
    window.document.body.innerHTML = markup;
    await check(window);
  } finally {
    await window.happyDOM.close();
  }
}

test("normalizes release URL scheme, trailing slash and text-view suffix", () => {
  assert.equal(normalizeReleaseUrl(releaseUrl), "createsend.com/t/t-release-1");
  assert.equal(normalizeReleaseUrl("http://createsend.com/t/t-release-1/"), "createsend.com/t/t-release-1");
  assert.equal(normalizeReleaseUrl("https://createsend.com/t/t-release-1?source=feed#body"), "createsend.com/t/t-release-1");
  assert.equal(normalizeReleaseUrl("javascript:alert(1)"), null);
});

test("selects the same-origin datastore endpoint for the dev host", () => {
  assert.equal(
    mappedWarningsEndpointForHost("ntgov-web-dev.matrix.squiz.cloud"),
    "https://ntgov-web-dev.matrix.squiz.cloud/securent/_design/integrations/mapped-warnings",
  );
  assert.equal(mappedWarningsEndpointForHost("127.0.0.1"), "/api/media-releases/mapped-warnings");
  assert.equal(
    mappedWarningsEndpointForHost("securent.nt.gov.au"),
    "https://securent.nt.gov.au/_design/integrations/mapped-warnings",
  );
});

test("requires exactly one matching datastore record", () => {
  assert.equal(findWarningRecord([record], releaseUrl), record);
  assert.equal(findWarningRecord([], releaseUrl), null);
  assert.equal(findWarningRecord([record, { ...record }], releaseUrl), null);
});

test("validates fields and truncates datastore blurbs to 150 words", () => {
  const blurb = Array.from({ length: 151 }, (_, index) => `word${index}`).join(" ");
  const content = prepareWarningContent({ ...record, blurb }, releaseUrl);
  assert.equal(content.blurb.split(" ").length, 150);
  assert.equal(content.blurb.endsWith("word149"), true);
  assert.equal(prepareWarningContent({ ...record, blurb: "" }, releaseUrl), null);
  assert.equal(prepareWarningContent({ ...record, warningLevel: "unknown" }, releaseUrl), null);
});

test("populates Automatic accordions safely and leaves Manual accordions unchanged", async () => {
  const unsafeBlurb = "<img src=x onerror=alert(1)> warning details";
  await withWindow(
    `${accordionMarkup("auto")}${accordionMarkup("auto")}${accordionMarkup("manual")}`,
    async (window) => {
      let requests = 0;
      await initializeAutomaticWarningAccordions({
        root: window.document,
        endpoint: "/mapped",
        fetcher: async (url) => {
          requests += 1;
          assert.equal(url, "/mapped");
          return { ok: true, json: async () => [{ ...record, blurb: unsafeBlurb }] };
        },
      });

      const [automatic, automaticAgain, manual] = window.document.querySelectorAll("details");
      assert.equal(requests, 1);
      assert.equal(automatic.hidden, false);
      assert.equal(automaticAgain.hidden, false);
      assert.equal(automaticAgain.querySelector(".wysiwyg_123 p").textContent, unsafeBlurb);
      assert.equal(automatic.classList.contains("warning-level-decreasing_threat"), true);
      assert.equal(automatic.querySelector(".warning-accordion__level").textContent, "decreasing threat");
      assert.match(automatic.querySelector(".warning-accordion__title").textContent, /^Storm decreasing threat is now active/);
      assert.equal(automatic.querySelector(".warning-accordion__icon").getAttribute("src"), "https://securent.nt.gov.au/assets/storm-advice.webp");
      assert.deepEqual(
        [...automatic.querySelectorAll(".warning-accordion__location > span")].map((element) => element.textContent),
        record.location,
      );
      assert.equal(automatic.querySelector(".wysiwyg_123 p").textContent, unsafeBlurb);
      assert.equal(automatic.querySelector(".wysiwyg_123 img"), null);
      assert.equal(automatic.querySelector(".warning-accordion__body > a").getAttribute("href"), releaseUrl);

      assert.equal(manual.hidden, false);
      assert.equal(manual.querySelector(".warning-accordion__title").textContent, "advice");
      assert.equal(manual.querySelector(".wysiwyg_123").textContent.trim(), "Manual body");
      assert.equal(manual.querySelector(".warning-accordion__body > a").getAttribute("href"), "https://example.com/manual");
    },
  );
});

test("hides unmatched or incomplete Automatic accordions", async () => {
  await withWindow(
    `${accordionMarkup("auto")}${accordionMarkup("auto", "https://createsend.com/t/no-match")}`,
    async (window) => {
      const warnings = [];
      await initializeAutomaticWarningAccordions({
        root: window.document,
        fetcher: async () => ({ ok: true, json: async () => [{ ...record, blurb: "" }] }),
        logger: { warn: (...args) => warnings.push(args), error: () => {} },
      });
      assert.deepEqual([...window.document.querySelectorAll("details")].map((element) => element.hidden), [true, true]);
      assert.equal(warnings.length, 2);
    },
  );
});

test("hides Automatic accordions and reports datastore fetch failures", async () => {
  await withWindow(accordionMarkup("auto"), async (window) => {
    const errors = [];
    await initializeAutomaticWarningAccordions({
      root: window.document,
      fetcher: async () => { throw new Error("offline"); },
      logger: { error: (...args) => errors.push(args) },
    });
    assert.equal(window.document.querySelector("details").hidden, true);
    assert.match(String(errors[0][1]), /offline/);
  });
});

test("does not fetch when the page contains only Manual accordions", async () => {
  await withWindow(accordionMarkup("manual"), async (window) => {
    let requests = 0;
    await initializeAutomaticWarningAccordions({
      root: window.document,
      fetcher: async () => { requests += 1; },
    });
    assert.equal(requests, 0);
    assert.equal(window.document.querySelector("details").hidden, false);
  });
});
