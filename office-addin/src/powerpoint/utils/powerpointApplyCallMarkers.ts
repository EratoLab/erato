import { createApplyCallMarkers } from "../../core/clientActions/applyCallMarkers";

export const POWERPOINT_APPLY_CALLS_KEY = "erato.addin.powerpoint.applyCalls";

export const powerpointApplyCallMarkers = createApplyCallMarkers(
  POWERPOINT_APPLY_CALLS_KEY,
);
