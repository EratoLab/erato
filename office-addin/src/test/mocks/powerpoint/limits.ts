type PowerPointLimits = NonNullable<
  NonNullable<Window["MS_OFFICE_ADDIN_DEFAULT_SETTINGS"]>["powerpoint_limits"]
>;

/** Sets the deployment's PowerPoint limits. Returns the restore, so it can be returned from
 * beforeEach. */
export function setPowerPointLimits(limits: PowerPointLimits): () => void {
  const previous = window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
  window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = {
    ...previous,
    powerpoint_limits: { ...previous?.powerpoint_limits, ...limits },
  };
  return () => {
    if (previous === undefined) delete window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
    else window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = previous;
  };
}

type PowerPointFit = NonNullable<
  NonNullable<Window["MS_OFFICE_ADDIN_DEFAULT_SETTINGS"]>["powerpoint_fit"]
>;

/** Sets the deployment's fit settings. Returns the restore. */
export function setPowerPointFit(fit: PowerPointFit): () => void {
  const previous = window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
  window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = {
    ...previous,
    powerpoint_fit: { ...previous?.powerpoint_fit, ...fit },
  };
  return () => {
    if (previous === undefined) delete window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
    else window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = previous;
  };
}
