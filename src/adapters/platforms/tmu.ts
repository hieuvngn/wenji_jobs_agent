import type { PlatformAdapter } from "../types";
import { makeJobokoAdapter } from "./joboko";

export const adapterTmu: PlatformAdapter = makeJobokoAdapter({
  id: "tmu",
  label: "TMU Careers",
  host: "vieclam.tmu.edu.vn",
});
