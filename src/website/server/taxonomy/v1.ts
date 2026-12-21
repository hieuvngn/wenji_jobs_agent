export type RoleTerm = {
  code: string;
  label: string;
  industryGroup: string;
  aliases: string[];
};

export type LocationKind = "province" | "nationwide" | "remote";

export type LocationTerm = {
  code: string;
  label: string;
  kind: LocationKind;
  aliases: string[];
};

export type TaxonomyVersion = {
  version: number;
  publishedAt: string;
  roles: RoleTerm[];
  locations: LocationTerm[];
};

export type TargetRoleSuggestion = {
  code: string;
  label: string;
  industryGroup: string;
  taxonomyVersion: number;
  matchedText: string;
  score: number;
};

export type LocationSuggestion = {
  code: string;
  label: string;
  kind: LocationKind;
  taxonomyVersion: number;
  matchedText: string;
  score: number;
};

/**
 * Taxonomy v1 is immutable data. Later releases add a new version; they never
 * rewrite the meaning of data already stored against v1.
 */
export const TAXONOMY_V1: TaxonomyVersion = {
  version: 1,
  publishedAt: "2026-12-08T00:00:00.000Z",
  roles: [
    {
      code: "backend-developer",
      label: "Lập trình viên Backend",
      industryGroup: "Công nghệ thông tin",
      aliases: ["backend developer", "backend engineer", "lập trình viên backend", "lap trinh vien backend", "backend dev"],
    },
    {
      code: "frontend-developer",
      label: "Lập trình viên Frontend",
      industryGroup: "Công nghệ thông tin",
      aliases: ["frontend developer", "frontend engineer", "front-end developer", "lập trình viên frontend", "lap trinh vien frontend", "frontend dev"],
    },
    {
      code: "fullstack-developer",
      label: "Lập trình viên Fullstack",
      industryGroup: "Công nghệ thông tin",
      aliases: ["fullstack developer", "full stack developer", "full-stack engineer", "lập trình viên fullstack"],
    },
    {
      code: "devops-engineer",
      label: "Kỹ sư DevOps",
      industryGroup: "Công nghệ thông tin",
      aliases: ["devops engineer", "devops", "kỹ sư devops", "ky su devops", "sre"],
    },
    {
      code: "data-analyst",
      label: "Chuyên viên phân tích dữ liệu",
      industryGroup: "Công nghệ thông tin",
      aliases: ["data analyst", "business analyst", "chuyên viên phân tích dữ liệu", "phan tich du lieu"],
    },
    {
      code: "qa-engineer",
      label: "Kỹ sư kiểm thử",
      industryGroup: "Công nghệ thông tin",
      aliases: ["qa engineer", "qc engineer", "tester", "kiểm thử phần mềm", "kiem thu phan mem"],
    },
    {
      code: "product-manager",
      label: "Quản lý sản phẩm",
      industryGroup: "Công nghệ thông tin",
      aliases: ["product manager", "product owner", "quản lý sản phẩm", "quan ly san pham"],
    },
    {
      code: "accountant",
      label: "Kế toán",
      industryGroup: "Tài chính - Kế toán",
      aliases: ["accountant", "accounting", "kế toán", "ke toan", "kế toán tổng hợp", "ke toan tong hop"],
    },
    {
      code: "sales-executive",
      label: "Nhân viên kinh doanh",
      industryGroup: "Kinh doanh - Bán hàng",
      aliases: ["sales executive", "sales", "nhân viên kinh doanh", "nhan vien kinh doanh", "kinh doanh"],
    },
    {
      code: "marketing-executive",
      label: "Chuyên viên Marketing",
      industryGroup: "Marketing - Truyền thông",
      aliases: ["marketing executive", "marketing", "digital marketing", "chuyên viên marketing", "chuyen vien marketing"],
    },
    {
      code: "customer-service",
      label: "Nhân viên chăm sóc khách hàng",
      industryGroup: "Dịch vụ khách hàng",
      aliases: ["customer service", "customer support", "chăm sóc khách hàng", "cham soc khach hang"],
    },
    {
      code: "hr-executive",
      label: "Chuyên viên nhân sự",
      industryGroup: "Nhân sự",
      aliases: ["hr executive", "human resources", "chuyên viên nhân sự", "chuyen vien nhan su", "nhân sự"],
    },
  ],
  locations: [
    {
      code: "ha-noi",
      label: "Hà Nội",
      kind: "province",
      aliases: ["hà nội", "ha noi", "hn", "hanoi", "hà nội city"],
    },
    {
      code: "ho-chi-minh",
      label: "Hồ Chí Minh",
      kind: "province",
      aliases: ["hồ chí minh", "ho chi minh", "tp.hcm", "tp hcm", "tphcm", "hcm", "hcmc", "sài gòn", "sai gon", "saigon"],
    },
    {
      code: "da-nang",
      label: "Đà Nẵng",
      kind: "province",
      aliases: ["đà nẵng", "da nang", "danang", "dn"],
    },
    {
      code: "hai-phong",
      label: "Hải Phòng",
      kind: "province",
      aliases: ["hải phòng", "hai phong", "haiphong"],
    },
    {
      code: "can-tho",
      label: "Cần Thơ",
      kind: "province",
      aliases: ["cần thơ", "can tho", "cantho"],
    },
    {
      code: "binh-duong",
      label: "Bình Dương",
      kind: "province",
      aliases: ["bình dương", "binh duong", "binhduong"],
    },
    {
      code: "nationwide",
      label: "Toàn quốc",
      kind: "nationwide",
      aliases: ["toàn quốc", "toan quoc", "nationwide", "anywhere in vietnam", "việt nam", "vietnam"],
    },
    {
      code: "remote",
      label: "Remote",
      kind: "remote",
      aliases: ["remote", "work from home", "wfh", "làm việc từ xa", "lam viec tu xa", "từ xa", "tu xa"],
    },
  ],
};
