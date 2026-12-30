import type { PlatformAdapter } from "../types";
import { makeJobokoAdapter } from "./joboko";

// seibconnect.com is the Foreign Trade University (FTU) student job portal;
// the website source id/label stay "seibconnect"/"SEIB Connect".
const base = makeJobokoAdapter({
  id: "seibconnect",
  label: "SEIB Connect (FTU)",
  host: "seibconnect.com",
});

export const adapterSeibconnect: PlatformAdapter = {
  ...base,
  notes: `Cổng việc làm sinh viên của Trường Đại học Ngoại thương (FTU), vận hành trên nền JobOKO tại seibconnect.com (website ghi nhãn nguồn là "SEIB Connect"). ${base.notes}`,
};
