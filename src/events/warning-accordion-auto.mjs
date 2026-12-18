import { fetchMappedWarnings, mappedWarningsEndpoint } from "../media-releases/feeds.mjs";

const warningTypes = new Map([
  ["bushfire", { label: "Bushfire", icon: "fire" }],
  ["fire", { label: "Bushfire", icon: "fire" }],
  ["cyclone", { label: "Cyclone", icon: "cyclone" }],
  ["flood", { label: "Flooding", icon: "flood" }],
  ["flooding", { label: "Flooding", icon: "flood" }],
  ["storm", { label: "Storm", icon: "storm" }],
  ["heatwave", { label: "Heatwave", icon: "heat" }],
  ["health emergency", { label: "Health emergency", icon: "other" }],
  ["hazardous materials", { label: "Hazardous materials", icon: "other" }],
  ["tsunami", { label: "Tsunami", icon: "other" }],
]);

const warningLevels = new Map([
  ["advice", { label: "Advice", slug: "advice", icon: "advice" }],
  ["watch and act", { label: "Watch and act", slug: "watch_act", icon: "watch_act" }],
  ["emergency warning", { label: "Emergency warning", slug: "emergency_warning", icon: "emergency_warning" }],
  ["decreasing threat", { label: "Decreasing threat", slug: "decreasing_threat", icon: "advice" }],
]);

const warningLevelClasses = [...warningLevels.values()].map(({ slug }) => `warning-level-${slug}`);
const localPreviewHosts = new Set(["localhost", "127.0.0.1", "::1"]);
const mappedWarningsEndpoints = new Map([
  ["ntgov-web-dev.matrix.squiz.cloud", "https://ntgov-web-dev.matrix.squiz.cloud/securent/_design/integrations/mapped-warnings"],
]);

export function mappedWarningsEndpointForHost(hostname, fallback = mappedWarningsEndpoint) {
  if (localPreviewHosts.has(hostname)) return "/api/media-releases/mapped-warnings";
  return mappedWarningsEndpoints.get(hostname) || fallback;
}

function normalizedKey(value) {
  return value.trim().toLocaleLowerCase("en").replace(/[_-]+/g, " ").replace(/\s+/g, " ");
}

export function normalizeReleaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null;
    let pathname = url.pathname.replace(/\/+$/, "");
    pathname = pathname.replace(/\/t$/i, "").replace(/\/+$/, "");
    return `${url.hostname.toLocaleLowerCase("en")}${url.port ? `:${url.port}` : ""}${pathname || "/"}`;
  } catch {
    return null;
  }
}

export function findWarningRecord(records, releaseUrl) {
  const key = normalizeReleaseUrl(releaseUrl);
  if (!key || !Array.isArray(records)) return null;
  const matches = records.filter((record) =>
    record && normalizeReleaseUrl(record.WebVersionURL) === key);
  return matches.length === 1 ? matches[0] : null;
}

export function prepareWarningContent(record, releaseUrl) {
  const typeKey = typeof record?.emergencyType === "string" ? normalizedKey(record.emergencyType) : "";
  const levelKey = typeof record?.warningLevel === "string" ? normalizedKey(record.warningLevel) : "";
  const type = warningTypes.get(typeKey);
  const level = warningLevels.get(levelKey);
  const locationValues = Array.isArray(record?.location) ? record.location : [record?.location];
  const locations = locationValues
    .filter((location) => typeof location === "string")
    .map((location) => location.trim())
    .filter(Boolean);
  if (!type || !level || !locations.length || typeof record.blurb !== "string" || !record.blurb.trim()) return null;

  const url = typeof releaseUrl === "string" ? releaseUrl.trim() : "";
  if (!normalizeReleaseUrl(url)) return null;
  const blurb = record.blurb.trim().replace(/\s+/g, " ").split(" ").slice(0, 150).join(" ");
  if (!blurb) return null;

  return { type, level, locations, blurb, url };
}

function setSummary(title, { type, level }) {
  const levelElement = title.ownerDocument.createElement("span");
  levelElement.className = `warning-accordion__level warning-accordion__level--${level.slug}`;
  levelElement.textContent = level.label.toLocaleLowerCase("en");
  title.replaceChildren(
    title.ownerDocument.createTextNode(`${type.label} `),
    levelElement,
    title.ownerDocument.createTextNode(" is now active for these locations:"),
  );
}

function setLocations(container, locations) {
  const { ownerDocument } = container;
  container.replaceChildren(...locations.map((location) => {
    const item = ownerDocument.createElement("span");
    item.className = "warning-accordion__location";
    const text = ownerDocument.createElement("span");
    text.textContent = location;
    item.append(text);
    return item;
  }));
}

function setBlurb(container, blurb) {
  const paragraph = container.ownerDocument.createElement("p");
  paragraph.textContent = blurb;
  container.replaceChildren(paragraph);
}

function applyWarningContent(accordion, content) {
  const title = accordion.querySelector(".warning-accordion__title");
  const locations = accordion.querySelector(".warning-accordion__locations");
  const icon = accordion.querySelector(".warning-accordion__icon");
  const body = accordion.querySelector(".warning-accordion__body");
  const blurbContainer = body?.querySelector('[class*="wysiwyg_"]');
  if (!title || !locations || !icon || !body || !blurbContainer) return false;

  const { ownerDocument } = accordion;
  const nextIcon = new URL(icon.getAttribute("src"), ownerDocument.baseURI);
  nextIcon.pathname = nextIcon.pathname.replace(
    /[^/]+$/,
    `${content.type.icon}-${content.level.icon}.webp`,
  );
  const link = [...body.children].find((child) => child.matches("a"));
  const moreInfo = link || ownerDocument.createElement("a");

  setSummary(title, content);
  setLocations(locations, content.locations);
  setBlurb(blurbContainer, content.blurb);
  icon.src = nextIcon.href;
  accordion.classList.remove(...warningLevelClasses);
  accordion.classList.add(`warning-level-${content.level.slug}`);
  moreInfo.href = content.url;
  if (!link) {
    moreInfo.textContent = "More information →";
    body.append(moreInfo);
  }
  accordion.hidden = false;
  return true;
}

export async function initializeAutomaticWarningAccordions({
  root = document,
  fetcher = fetch,
  endpoint = mappedWarningsEndpoint,
  logger = console,
} = {}) {
  const accordions = [...root.querySelectorAll("details.warning-accordion[data-options]")]
    .filter((accordion) => accordion.dataset.options.trim().toLocaleLowerCase("en") === "auto");
  if (!accordions.length) return;

  let records;
  try {
    records = await fetchMappedWarnings(fetcher, endpoint);
  } catch (error) {
    logger.error("Unable to populate automatic warning accordions", error);
    accordions.forEach((accordion) => { accordion.hidden = true; });
    return;
  }

  for (const accordion of accordions) {
    try {
      const releaseUrl = accordion.dataset.mediaRelease;
      const record = findWarningRecord(records, releaseUrl);
      if (!record) {
        logger.warn("No mapped warning record matched the automatic accordion URL", releaseUrl);
        accordion.hidden = true;
        continue;
      }
      const content = prepareWarningContent(record, releaseUrl);
      if (!content) {
        logger.warn("Mapped warning record is missing supported type, level, location, or blurb", releaseUrl);
        accordion.hidden = true;
        continue;
      }
      if (applyWarningContent(accordion, content)) continue;
      logger.warn("Automatic warning accordion markup is missing required elements", releaseUrl);
      accordion.hidden = true;
    } catch (error) {
      logger.error("Unable to populate an automatic warning accordion", error);
      accordion.hidden = true;
    }
  }
}
