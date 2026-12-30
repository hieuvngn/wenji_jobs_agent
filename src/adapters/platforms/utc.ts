import type { PlatformAdapter } from "../types";
import { makeJobokoAdapter } from "./joboko";

export const adapterUtc: PlatformAdapter = makeJobokoAdapter({
  id: "utc",
  label: "UTC FIT Career Portal",
  host: "vieclam.fit.utc.edu.vn",
});
