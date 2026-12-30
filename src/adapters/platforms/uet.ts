import type { PlatformAdapter } from "../types";
import { makeJobokoAdapter } from "./joboko";

export const adapterUet: PlatformAdapter = makeJobokoAdapter({
  id: "uet",
  label: "UET Career Portal",
  host: "vieclam.uet.vnu.edu.vn",
});
