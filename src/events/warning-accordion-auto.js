import { mappedWarningsEndpoint } from "../media-releases/feeds.mjs";
import { initializeAutomaticWarningAccordions } from "./warning-accordion-auto.mjs";

const isLocalPreview = ["localhost", "127.0.0.1", "::1"].includes(window.location.hostname);
const endpoint = isLocalPreview ? "/api/media-releases/mapped-warnings" : mappedWarningsEndpoint;

initializeAutomaticWarningAccordions({ endpoint }).catch((error) => {
  console.error("Unable to initialize automatic warning accordions", error);
});
