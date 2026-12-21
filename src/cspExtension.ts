// Browsers may reduce a cross-origin CSP location to its scheme alone.
// Match before URL resolution. Explicit paths such as /chrome-extension
// and HTTPS URLs mentioning an extension are ordinary web resources.
export const cspExtensionScheme = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const scheme =
    /^(chrome-extension|moz-extension|safari-web-extension|safari-extension)(?::|$)/iu.exec(
      value.trim(),
    )?.[1];
  return scheme ? scheme.toLowerCase() + ":" : undefined;
};
