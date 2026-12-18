import {
  initializeAutomaticWarningAccordions, mappedWarningsEndpointForHost,
} from "./warning-accordion-auto.mjs";

const endpoint = mappedWarningsEndpointForHost(window.location.hostname);

initializeAutomaticWarningAccordions({ endpoint }).catch((error) => {
  console.error("Unable to initialize automatic warning accordions", error);
});
