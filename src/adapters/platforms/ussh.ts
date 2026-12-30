import type { PlatformAdapter } from "../types";
import { makeJobokoAdapter } from "./joboko";

export const adapterUssh: PlatformAdapter = makeJobokoAdapter({
  id: "ussh",
  label: "USSH Career Portal",
  host: "vieclam.ussh.vnu.edu.vn",
});
