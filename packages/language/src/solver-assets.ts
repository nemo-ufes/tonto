import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

/** Extension bundling replaces this module to preserve the asset location. */
const compiled = new URL('./solvers/z3/', import.meta.url);
export const z3Directory = fileURLToPath(existsSync(compiled) ? compiled : new URL('../out/solvers/z3/', import.meta.url));
const alloy = new URL('./solvers/ExploreAlloy.java', import.meta.url);
export const alloySource = fileURLToPath(existsSync(alloy) ? alloy : new URL('../src/solvers/ExploreAlloy.java', import.meta.url));
