export type SkillLexiconEntry = {
  code: string;
  label: string;
  aliases: string[];
  category: "technology" | "business" | "office" | "soft";
};

/**
 * Curated v1 vocabulary for deterministic CV extraction.
 * Longest aliases win; matching is case/diacritic-insensitive.
 * This is intentionally a data file, not an LLM call.
 */
export const SKILL_LEXICON: SkillLexiconEntry[] = [
  { code: "javascript", label: "JavaScript", aliases: ["javascript", "js", "java script"], category: "technology" },
  { code: "typescript", label: "TypeScript", aliases: ["typescript", "ts"], category: "technology" },
  { code: "react", label: "React", aliases: ["reactjs", "react.js", "react"], category: "technology" },
  { code: "react-native", label: "React Native", aliases: ["react native"], category: "technology" },
  { code: "vue", label: "Vue.js", aliases: ["vuejs", "vue.js", "vue"], category: "technology" },
  { code: "angular", label: "Angular", aliases: ["angular"], category: "technology" },
  { code: "nextjs", label: "Next.js", aliases: ["nextjs", "next.js"], category: "technology" },
  { code: "nodejs", label: "Node.js", aliases: ["nodejs", "node.js", "node js"], category: "technology" },
  { code: "python", label: "Python", aliases: ["python", "python3"], category: "technology" },
  { code: "java", label: "Java", aliases: ["java"], category: "technology" },
  { code: "php", label: "PHP", aliases: ["php"], category: "technology" },
  { code: "golang", label: "Go", aliases: ["golang"], category: "technology" },
  { code: "dotnet", label: ".NET", aliases: [".net", "dotnet", "asp.net"], category: "technology" },
  { code: "csharp", label: "C#", aliases: ["c#", "c sharp"], category: "technology" },
  { code: "sql", label: "SQL", aliases: ["sql"], category: "technology" },
  { code: "postgresql", label: "PostgreSQL", aliases: ["postgresql", "postgres", "psql"], category: "technology" },
  { code: "mysql", label: "MySQL", aliases: ["mysql"], category: "technology" },
  { code: "mongodb", label: "MongoDB", aliases: ["mongodb", "mongo"], category: "technology" },
  { code: "redis", label: "Redis", aliases: ["redis"], category: "technology" },
  { code: "docker", label: "Docker", aliases: ["docker"], category: "technology" },
  { code: "kubernetes", label: "Kubernetes", aliases: ["kubernetes", "k8s"], category: "technology" },
  { code: "aws", label: "AWS", aliases: ["aws", "amazon web services"], category: "technology" },
  { code: "gcp", label: "GCP", aliases: ["gcp", "google cloud", "google cloud platform"], category: "technology" },
  { code: "azure", label: "Azure", aliases: ["azure"], category: "technology" },
  { code: "git", label: "Git", aliases: ["git"], category: "technology" },
  { code: "github-actions", label: "GitHub Actions", aliases: ["github actions"], category: "technology" },
  { code: "cicd", label: "CI/CD", aliases: ["ci/cd", "cicd", "ci cd"], category: "technology" },
  { code: "rest-api", label: "REST API", aliases: ["rest api", "restful api", "restful"], category: "technology" },
  { code: "graphql", label: "GraphQL", aliases: ["graphql"], category: "technology" },
  { code: "kafka", label: "Kafka", aliases: ["kafka"], category: "technology" },
  { code: "spring", label: "Spring Boot", aliases: ["spring boot", "springboot", "spring"], category: "technology" },
  { code: "laravel", label: "Laravel", aliases: ["laravel"], category: "technology" },
  { code: "tailwind", label: "Tailwind CSS", aliases: ["tailwind css", "tailwindcss", "tailwind"], category: "technology" },
  { code: "figma", label: "Figma", aliases: ["figma"], category: "technology" },
  { code: "jira", label: "Jira", aliases: ["jira"], category: "technology" },
  { code: "agile", label: "Agile", aliases: ["agile"], category: "business" },
  { code: "scrum", label: "Scrum", aliases: ["scrum"], category: "business" },
  { code: "machine-learning", label: "Machine Learning", aliases: ["machine learning", "học máy"], category: "technology" },
  { code: "data-analysis", label: "Phân tích dữ liệu", aliases: ["data analysis", "data analyst", "phân tích dữ liệu", "phan tich du lieu"], category: "business" },
  { code: "excel", label: "Excel", aliases: ["excel", "microsoft excel"], category: "office" },
  { code: "power-bi", label: "Power BI", aliases: ["power bi", "powerbi"], category: "office" },
  { code: "tableau", label: "Tableau", aliases: ["tableau"], category: "office" },
  { code: "sap", label: "SAP", aliases: ["sap"], category: "business" },
  { code: "salesforce", label: "Salesforce", aliases: ["salesforce"], category: "business" },
  { code: "seo", label: "SEO", aliases: ["seo", "search engine optimization"], category: "business" },
  { code: "google-analytics", label: "Google Analytics", aliases: ["google analytics", "ga4"], category: "business" },
  { code: "digital-marketing", label: "Digital Marketing", aliases: ["digital marketing", "marketing online", "marketing số"], category: "business" },
  { code: "project-management", label: "Quản lý dự án", aliases: ["project management", "quản lý dự án", "quan ly du an"], category: "business" },
  { code: "accounting", label: "Kế toán", aliases: ["accounting", "accountant", "kế toán", "ke toan"], category: "business" },
  { code: "bookkeeping", label: "Bookkeeping", aliases: ["bookkeeping", "ghi sổ"], category: "business" },
  { code: "financial-reporting", label: "Báo cáo tài chính", aliases: ["financial reporting", "báo cáo tài chính", "bao cao tai chinh"], category: "business" },
  { code: "sales", label: "Kinh doanh", aliases: ["sales", "kinh doanh", "bán hàng", "ban hang"], category: "business" },
  { code: "customer-service", label: "Chăm sóc khách hàng", aliases: ["customer service", "customer support", "chăm sóc khách hàng", "cham soc khach hang"], category: "business" },
  { code: "english", label: "Tiếng Anh", aliases: ["english", "tiếng anh", "tieng anh"], category: "soft" },
  { code: "communication", label: "Giao tiếp", aliases: ["communication", "giao tiếp", "giao tiep"], category: "soft" },
  { code: "teamwork", label: "Làm việc nhóm", aliases: ["teamwork", "team work", "làm việc nhóm", "lam viec nhom"], category: "soft" },
];
