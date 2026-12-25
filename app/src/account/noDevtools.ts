// Pinia's development inspector reads localStorage during module evaluation.
// The private loopback gallery must also boot when browser storage is denied.
export const setupDevtoolsPlugin = () => undefined
