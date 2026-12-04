// Convenience hub for the hand-copied reading-correction workflow. The canonical
// domain module lives at ./climate/corrections.ts and the session command layer
// at ./journal/corrections.ts; this barrel re-exports the complete surface.
export * from "./journal/corrections.ts";
