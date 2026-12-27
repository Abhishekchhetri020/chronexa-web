import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";
import indexableSelectors from "./css-index.postcss.js";

/**
 * The Astryx stylesheet has a few rules like ":where(.x:has(:focus-visible) *)"
 * for components this app does not use. Each one makes the browser restyle the
 * whole page (about 50 ms) whenever any text on it changes, so leave them out.
 */
const withoutPageWideRules = {
  postcssPlugin: "chrx-without-page-wide-rules",
  Once(root) {
    if (!root.source?.input?.file?.includes("@astryxdesign/core")) return;
    root.walkRules(/:has\(/, rule => rule.remove());
  },
};

export default {
  plugins: [withoutPageWideRules, tailwindcss, autoprefixer, indexableSelectors],
};
