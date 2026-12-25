// ─── All static content for NextGenAML landing page ─────────────────────────

export const NAV_LINKS = [
  { label: "Solution", href: "#typologies" },
  { label: "Technology", href: "#tech-stack" },
  { label: "Architecture", href: "#architecture" },
];

export const TYPOLOGIES = [
  {
    id: "layering",
    title: "Rapid Movement",
    body: "Payments minutes apart, or one account paying many others, raise the risk score.",
    tag: "gap < 5 minutes, or > 5 receivers",
    accent: "#003F7A",
    accentDim: "rgba(0,63,122,0.12)",
  },
  {
    id: "circular",
    title: "Circular Flow",
    body: "Money that leaves an account and comes back to it through others: A→B→C→A.",
    tag: "loops of 3–6 accounts",
    accent: "#DA251C",
    accentDim: "rgba(218,37,28,0.12)",
  },
  {
    id: "structuring",
    title: "Structuring / Smurfing",
    body: "Several transfers just below a round limit, such as ₹10,000 or ₹10 lakh, within an hour.",
    tag: "90–100% of a limit",
    accent: "#00579C",
    accentDim: "rgba(0,87,156,0.12)",
  },
  {
    id: "dormant",
    title: "Dormant Activation",
    body: "An account that was quiet for 30 days or more and then starts moving money again.",
    tag: "30+ quiet days",
    accent: "#003F7A",
    accentDim: "rgba(0,63,122,0.12)",
  },
];

export const ARCH_LAYERS = [
  {
    id: "data",
    name: "DATA",
    tech: "SQLite",
    specs: ["Payments in whole paise", "All-or-nothing transfers", "Encrypted voiceprints"],
    color: "#00579C",
  },
  {
    id: "ml",
    name: "RISK SCORING",
    tech: "Graph + rules + model",
    specs: ["NetworkX graph", "Pattern rules", "scikit-learn model"],
    color: "#003F7A",
  },
  {
    id: "api",
    name: "SERVER",
    tech: "FastAPI",
    specs: ["Role check on every route", "Live updates", "Audit log"],
    color: "#DA251C",
  },
  {
    id: "dashboard",
    name: "SCREENS",
    tech: "Next.js",
    specs: ["Customer app", "Bank console", "Separate sign-ins"],
    color: "#00579C",
  },
];

export const TECH_ROWS = [
  {
    label: "Risk",
    items: [
      { name: "NetworkX", color: "#00579C" },
      { name: "scikit-learn", color: "#003F7A" },
      { name: "pandas", color: "#003F7A" },
    ],
  },
  {
    label: "Voice",
    items: [
      { name: "CAM++ voice matching", color: "#DA251C" },
      { name: "sherpa-onnx", color: "#003F7A" },
      { name: "Sarvam speech", color: "#003F7A" },
    ],
  },
  {
    label: "Server",
    items: [
      { name: "FastAPI", color: "#00579C" },
      { name: "SQLAlchemy", color: "#00579C" },
      { name: "SQLite", color: "#003F7A" },
    ],
  },
  {
    label: "Screens",
    items: [
      { name: "Next.js", color: "#4D8EFF" },
      { name: "D3", color: "#22C55E" },
      { name: "Recharts", color: "#FFB547" },
    ],
  },
];

export const HOW_IT_WORKS_STEPS = [
  {
    number: "01",
    title: "Set up your voice",
    body: "A new customer records their voice once. That opens a demo wallet with ₹10,000 and a UPI ID.",
    code: "Voice KYC (demo)",
    accent: "#4D8EFF",
  },
  {
    number: "02",
    title: "Pay by speaking",
    body: "Each payment shows a new sentence. The money moves only if the words and the voice both match.",
    code: "3 tries per payment",
    accent: "#A78BFA",
  },
  {
    number: "03",
    title: "Score the payment",
    body: "The server scores the payment against the network of transfers and its patterns.",
    code: "risk score 0–100",
    accent: "#FFB547",
  },
  {
    number: "04",
    title: "Bank staff decide",
    body: "Risky payments wait for a person. Staff approve or reject them with a note, and can draft a report.",
    code: "every decision is in the audit log",
    accent: "#FF3D57",
  },
];
