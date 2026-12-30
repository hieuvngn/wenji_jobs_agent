import type { PlatformAdapter } from "../types";
import { makeJobokoAdapter } from "./joboko";

export const adapterHus: PlatformAdapter = makeJobokoAdapter({
  id: "hus",
  label: "HUS Career Portal",
  host: "vieclam.hus.vnu.edu.vn",
});
