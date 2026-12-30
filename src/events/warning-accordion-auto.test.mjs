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

test("validates required datastore fields", () => {
  assert.equal(prepareWarningContent(record, releaseUrl).blurb, record.blurb);
  assert.equal(prepareWarningContent({ ...record, blurb: "" }, releaseUrl), null);
  assert.equal(prepareWarningContent({ ...record, warningLevel: "unknown" }, releaseUrl), null);
});

test("removes trailing full stops from automatic location bullets", async () => {
  const locations = [" West Arnhem. ", "St. John.", "Darwin", "."];
  await withWindow(`${accordionMarkup("auto")}${accordionMarkup("manual")}`, async (window) => {
    const [automatic, manual] = window.document.querySelectorAll("details");
    manual.querySelector(".warning-accordion__location > span").textContent = "Manual place.";
    await initializeAutomaticWarningAccordions({
      root: window.document,
      fetcher: async () => ({ ok: true, json: async () => [{ ...record, location: locations }] }),
    });
    assert.deepEqual(
      [...automatic.querySelectorAll(".warning-accordion__location > span")].map((element) => element.textContent),
      ["West Arnhem", "St. John", "Darwin"],
    );
    assert.equal(manual.querySelector(".warning-accordion__location > span").textContent, "Manual place.");
  });
  assert.deepEqual(prepareWarningContent({ ...record, location: " West Arnhem. " }, releaseUrl).locations, ["West Arnhem"]);
  assert.equal(prepareWarningContent({ ...record, location: "." }, releaseUrl), null);
});

test("shows loading states until automatic warnings finish, without changing manual accordions", async () => {
  await withWindow(`${accordionMarkup(" AUTO ")}${accordionMarkup("auto")}${accordionMarkup("manual")}`, async (window) => {
    let resolveFetch;
    const fetchPending = new Promise((resolve) => { resolveFetch = resolve; });
    const [automatic, unmatched, manual] = window.document.querySelectorAll("details");
    unmatched.dataset.mediaRelease = "https://createsend.com/t/no-match";
    automatic.setAttribute("aria-busy", "false");
    const pending = initializeAutomaticWarningAccordions({
      root: window.document,
      fetcher: () => fetchPending,
      logger: { warn: () => {} },
    });

    assert.equal(automatic.getAttribute("aria-busy"), "true");
    assert.equal(unmatched.getAttribute("aria-busy"), "true");
    assert.equal(manual.hasAttribute("aria-busy"), false);
    assert.equal(automatic.hasAttribute("data-warning-ready"), false);
    assert.equal(window.document.querySelectorAll('[role="status"]').length, 2);

    resolveFetch({ ok: true, json: async () => [record] });
    await pending;
    assert.equal(automatic.hasAttribute("data-warning-ready"), true);
    assert.equal(automatic.getAttribute("aria-busy"), "false");
    assert.equal(automatic.hidden, false);
    assert.equal(unmatched.hidden, true);
    assert.equal(unmatched.hasAttribute("aria-busy"), false);
    assert.equal(manual.hasAttribute("data-warning-ready"), false);
    assert.equal(window.document.querySelectorAll('[role="status"]').length, 0);
  });
});

test("populates Automatic accordions safely and leaves Manual accordions unchanged", async () => {
  const blurb = '<p onclick="alert(1)">Warning <strong>details</strong></p><ul><li>Stay safe</li></ul>' +
    '<p><a href="https://example.com/advice" onclick="alert(1)">Advice</a> ' +
    '<a href="javascript:alert(1)">Bad link</a><img src=x onerror=alert(1)>' +
    '<script>alert(1)</script><svg><a href="javascript:alert(1)">unsafe</a></svg></p>';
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
          return { ok: true, json: async () => [{ ...record, blurb }] };
        },
      });

      const [automatic, automaticAgain, manual] = window.document.querySelectorAll("details");
      assert.equal(requests, 1);
      assert.equal(automatic.hidden, false);
      assert.equal(automaticAgain.hidden, false);
      assert.equal(automaticAgain.querySelector(".wysiwyg_123 strong").textContent, "details");
      assert.equal(automatic.classList.contains("warning-level-decreasing_threat"), true);
      assert.equal(automatic.querySelector(".warning-accordion__level").textContent, "decreasing threat");
      assert.match(automatic.querySelector(".warning-accordion__title").textContent, /^Storm decreasing threat is now active/);
      assert.equal(automatic.querySelector(".warning-accordion__icon").getAttribute("src"), "https://securent.nt.gov.au/assets/storm-advice.webp");
      assert.deepEqual(
        [...automatic.querySelectorAll(".warning-accordion__location > span")].map((element) => element.textContent),
        record.location,
      );
      const body = automatic.querySelector(".wysiwyg_123");
      assert.equal(body.querySelector("p").textContent, "Warning details");
      assert.equal(body.querySelector("p").hasAttribute("onclick"), false);
      assert.equal(body.querySelector("ul li").textContent, "Stay safe");
      assert.equal(body.querySelector("a").getAttribute("href"), "https://example.com/advice");
      assert.equal(body.querySelector("a").hasAttribute("onclick"), false);
      assert.equal(body.querySelectorAll("a")[1].hasAttribute("href"), false);
      assert.equal(body.querySelector("img, script, svg"), null);
      assert.equal(body.textContent.includes("alert(1)"), false);
      assert.equal(automatic.querySelector(".warning-accordion__body > a").getAttribute("href"), releaseUrl);

      assert.equal(manual.hidden, false);
      assert.equal(manual.querySelector(".warning-accordion__title").textContent, "advice");
      assert.equal(manual.querySelector(".wysiwyg_123").textContent.trim(), "Manual body");
      assert.equal(manual.querySelector(".warning-accordion__body > a").getAttribute("href"), "https://example.com/manual");
    },
  );
});

test("limits rendered HTML to 150 words without splitting tags or counting attributes", async () => {
  const words = Array.from({ length: 148 }, (_, index) => `word${index}`).join(" ");
  const blurb = `<p>${words}</p><ul><li><strong>next</strong>word</li>` +
    '<li><a href="https://example.com/advice">last &amp; extra</a></li></ul>';
  await withWindow(accordionMarkup("auto"), async (window) => {
    await initializeAutomaticWarningAccordions({
      root: window.document,
      fetcher: async () => ({ ok: true, json: async () => [{ ...record, blurb }] }),
    });
    const body = window.document.querySelector(".wysiwyg_123");
    assert.equal(body.querySelector("strong").textContent, "next");
    assert.equal(body.querySelectorAll("li")[0].textContent, "nextword");
    assert.equal(body.querySelectorAll("li")[1].textContent.trim(), "last...");
    assert.equal(body.textContent.includes("extra"), false);
  });
});

test("adds an ellipsis only when a blurb exceeds 150 words", async () => {
  for (const count of [149, 150, 151]) {
    const words = Array.from({ length: count }, (_, index) => `word${index}`).join(" ");
    await withWindow(accordionMarkup("auto"), async (window) => {
      await initializeAutomaticWarningAccordions({
        root: window.document,
        fetcher: async () => ({ ok: true, json: async () => [{ ...record, blurb: `${words}   ` }] }),
      });
      const body = window.document.querySelector(".wysiwyg_123");
      const expected = Array.from({ length: Math.min(count, 150) }, (_, index) => `word${index}`).join(" ");
      assert.equal(body.textContent.trim(), `${expected}${count > 150 ? "..." : ""}`);
    });
  }
});

test("places the ellipsis after the last visible word across HTML elements", async () => {
  const words = Array.from({ length: 149 }, (_, index) => `word${index}`).join(" ");
  const blurb = `<p>${words} <strong>last </strong></p><p>omitted</p>`;
  await withWindow(accordionMarkup("auto"), async (window) => {
    await initializeAutomaticWarningAccordions({
      root: window.document,
      fetcher: async () => ({ ok: true, json: async () => [{ ...record, blurb }] }),
    });
    const body = window.document.querySelector(".wysiwyg_123");
    assert.equal(body.querySelector("strong").textContent, "last...");
    assert.equal(body.querySelectorAll("p").length, 1);
  });
});

test("does not count discarded markup as truncated content", async () => {
  const words = Array.from({ length: 150 }, (_, index) => `word${index}`).join(" ");
  await withWindow(accordionMarkup("auto"), async (window) => {
    await initializeAutomaticWarningAccordions({
      root: window.document,
      fetcher: async () => ({ ok: true, json: async () => [{ ...record, blurb: `<p>${words}</p><script>ignored</script>` }] }),
    });
    assert.equal(window.document.querySelector(".wysiwyg_123").textContent, words);
  });
});

test("continues to render plain-text blurbs", async () => {
  await withWindow(accordionMarkup("auto"), async (window) => {
    await initializeAutomaticWarningAccordions({
      root: window.document,
      fetcher: async () => ({ ok: true, json: async () => [record] }),
    });
    assert.equal(window.document.querySelector(".wysiwyg_123 p").textContent, "Warning details");
  });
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
    assert.equal(window.document.querySelector("details").hasAttribute("aria-busy"), false);
    assert.equal(window.document.querySelector('[role="status"]'), null);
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
