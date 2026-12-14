/**
 * The options of `lingui/no-unlocalized-strings`: user-facing text goes through Lingui, while
 * class names, technical identifiers and developer messages do not.
 *
 * The frontend and the Office add-in both draw what users read, so both packages import these
 * options rather than keeping hand-synchronised copies. Each package still chooses its own
 * `files`/`ignores`, because their source layouts differ.
 */
export const unlocalizedStringsOptions = {
  // Ignore JSX attribute names that contain technical values
  ignoreNames: ["className", "class"],

  // Ignore logging and debugging function calls
  ignoreFunctions: [
    // Standard logging functions
    "console\\.(log|error|warn|info|debug|trace)",

    // Custom logger functions (common patterns)
    "logger\\.(log|error|warn|info|debug|trace|verbose)",
    "log\\.(log|error|warn|info|debug|trace|verbose)",

    // Logger creation functions
    "createLogger",
    "getLogger",

    // Development and debugging functions
    "debugLog",
    "devLog",
    "trace",

    // Error tracking functions
    "reportError",
    "captureException",
    "logError",

    // Metrics and analytics (usually technical identifiers)
    "track",
    "analytics",
    "gtag",

    // Navigation functions (routes/URLs are technical, not user text)
    "navigate",
    "router\\.(push|replace|back|forward|go|prefetch)",
    "history\\.(push|replace|back|forward|go)",
    "redirect",
    "permanentRedirect",
    "rewrite",
    "notFound",

    // DOM API functions (technical identifiers)
    "document\\.(getElementById|querySelector|querySelectorAll|createElement|getElementsByClassName|getElementsByTagName)",
    "element\\.(setAttribute|getAttribute|classList)",
    "container\\.(addEventListener|removeEventListener|scrollTo|scrollIntoView)",
    "window\\.(addEventListener|removeEventListener|requestAnimationFrame|setTimeout|clearTimeout)",

    // Error throwing (developer errors, not user-facing)
    "throw",
    "Error",
    "TypeError",
    "ReferenceError",
    "SyntaxError",

    // Common development utility functions
    "assert",
    "invariant",
    "warning",

    // String methods for technical checks (not user content)
    "\\.includes",
    "\\.startsWith",
    "\\.endsWith",
    "\\.indexOf",
    "\\.search",
    "\\.match",
    "\\.test",
  ],

  // Ignore common development/technical patterns
  ignore: [
    // Technical identifiers and debug prefixes
    "^\\[DEBUG.*?\\]",
    "^\\[TRACE.*?\\]",
    "^\\[ERROR.*?\\]",
    "^\\[WARN.*?\\]",
    "^\\[INFO.*?\\]",

    // Tailwind CSS class names (never user-facing text)
    "^[a-z-]+:[a-z-]+", // Tailwind modifiers like "hover:", "focus:", "lg:"
    "^(sm|md|lg|xl|2xl):", // Responsive prefixes
    "^(hover|focus|active|disabled|visited):", // State prefixes
    "^(group|peer)-", // Group/peer modifiers
    "^text-(xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)$", // Text sizes
    "^(p|m|px|py|mx|my|pt|pr|pb|pl|mt|mr|mb|ml)-", // Spacing utilities
    "^(w|h|min-w|min-h|max-w|max-h)-", // Sizing utilities
    "^(bg|text|border|ring|shadow)-", // Color utilities
    "^(flex|grid|block|inline|hidden|relative|absolute|fixed|sticky)$", // Layout utilities
    "^(rounded|border|shadow|opacity|z)-", // Visual utilities
    "^(inset|top|right|bottom|left)-", // Position utilities
    "^(space|divide|gap)-", // Spacing utilities
    "^theme-", // Custom theme classes
    "^[a-z]+[a-z0-9:-]*$", // General Tailwind utility pattern (covers inset-0, z-50, etc.)

    // Multi-class Tailwind strings (space-separated utilities)
    "^[a-z0-9:-]+(\\s+[a-z0-9:-]+)+$", // Multiple space-separated classes (including colons for modifiers)
    "^[a-z-]+:[a-z0-9:-]+(\\s+[a-z-]+:[a-z0-9:-]+)*$", // Modifier classes with spaces

    // Logging context strings (internal debugging, not user-facing)
    "SSE closed unexpectedly",
    "SSE closed normally",
    "SSE error",
    "Assistant message completed",
    "Send message error",
    "Message cancelled",
    "Connection error",
    "Upload failed",
    "Upload completed",
    "Query invalidated",
    "Cache cleared",

    // Technical strings used in .includes(), .startsWith(), etc. checks
    "^completed$",
    "^error$",
    "^loading$",
    "^pending$",
    "^success$",
    "^failed$",
    "^cancelled$",
    "^active$",
    "^inactive$",
    "^enabled$",
    "^disabled$",

    // DOM element IDs and technical selectors
    "^root$",
    "^app$",
    "^main$",
    "^#[a-zA-Z]", // CSS selectors starting with #
    "^\\.[a-zA-Z]", // CSS class selectors starting with .
    "^\\[.*?\\]$", // CSS attribute selectors like [role="menuitem"]
    "^\\[.*?=.*?\\]$", // CSS attribute selectors with values

    // Developer error messages (technical, not user-facing)
    "Could not find.*element",
    "Failed to.*element",
    "Element.*not found",
    "Missing.*element",

    // DOM event names (technical identifiers)
    "^scroll$",
    "^click$",
    "^resize$",
    "^load$",
    "^error$",
    "^focus$",
    "^blur$",
    "^change$",
    "^input$",
    "^submit$",
    "^keydown$",
    "^keyup$",
    "^mousedown$",
    "^mouseup$",
    "^mouseover$",
    "^mouseout$",

    // ARIA roles and HTML attributes (technical identifiers)
    "^menuitem$",
    "^menu$",
    "^button$",
    "^dialog$",
    "^listbox$",
    "^option$",
    "^tab$",
    "^tabpanel$",
    "^tablist$",
    "^combobox$",
    "^textbox$",
    "^checkbox$",
    "^radio$",
    "^slider$",
    "^progressbar$",
    "^alert$",
    "^alertdialog$",
    "^tooltip$",
    "^presentation$",
    "^none$",
    "^main$",
    "^navigation$",
    "^banner$",
    "^contentinfo$",
    "^complementary$",
    "^search$",
    "^form$",
    "^region$",

    // CSS property values (technical identifiers)
    "^auto$",
    "^smooth$",
    "^none$",
    "^inherit$",
    "^initial$",
    "^unset$",
    "^flex$",
    "^block$",
    "^inline$",
    "^absolute$",
    "^relative$",
    "^fixed$",
    "^sticky$",
    "^hidden$",
    "^visible$",
    "^scroll$",
    "^nowrap$",
    "^wrap$",
    "^center$",
    "^left$",
    "^right$",
    "^top$",
    "^bottom$",

    // Common technical patterns
    "rgba?\\(",
    "hsla?\\(",
    "calc\\(",
    "var\\(--",

    // CSS custom property names (CSS variables)
    "^--[a-zA-Z][a-zA-Z0-9-]*$", // CSS custom properties like "--theme-focus-ring"

    // React/Next.js directives
    "^use client$",
    "^use server$",

    // HTTP headers and values (technical identifiers)
    "^Content-Type$",
    "^Authorization$",
    "^Accept$",
    "^User-Agent$",
    "^Cache-Control$",
    "^multipart/form-data$",
    "^application/json$",
    "^text/html$",
    "^text/plain$",
    "^application/x-www-form-urlencoded$",

    // React Query/TanStack Query keys (technical identifiers)
    "^tokenEstimation$",
    "^chatHistory$",
    "^chatMessages$",
    "^fileUpload$",
    "^userProfile$",
    "^[a-z][a-zA-Z]*Estimation$", // camelCase ending with "Estimation"
    "^[a-z][a-zA-Z]*History$", // camelCase ending with "History"
    "^[a-z][a-zA-Z]*Upload$", // camelCase ending with "Upload"
    "^[a-z][a-zA-Z]*Profile$", // camelCase ending with "Profile"
    "^[a-z][a-zA-Z]*Messages$", // camelCase ending with "Messages"
    "^[a-z][a-zA-Z]*Query$", // camelCase ending with "Query"
    "^[a-z][a-zA-Z]*Mutation$", // camelCase ending with "Mutation"
    "^[a-z][a-zA-Z]*Cache$", // camelCase ending with "Cache"
    "^[a-z][a-zA-Z]*Store$", // camelCase ending with "Store"

    // URLs and technical identifiers
    "^https?://",
    "^[a-z]+://",
    "^[A-Z_]+$", // All caps constants
    "^[a-z]+\\.[a-z]+", // Object paths like "user.name"
  ],
};
