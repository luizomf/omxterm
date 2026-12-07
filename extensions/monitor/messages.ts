import type { SupportedLanguage } from "../../src/shared/i18n.js";

const english = {
  hint: "This computer's figures, read only while this panel is shown.",
  learnMore: "Learn more",
  loading: "Measuring…",
  failed: "This computer couldn't be measured. It tries again on its own.",
  unsupported: "System Monitor works on Linux only.",
  unavailableText: "Unavailable",
  system: "System",
  os: "Operating system",
  kernel: "Kernel",
  arch: "Architecture",
  uptime: "Uptime",
  cpu: "CPU",
  cores: (count: number) => (count === 1 ? "1 core" : `${count} cores`),
  core: (index: number, percent: string) => `Core ${index}: ${percent}`,
  load: (one: string, five: string, fifteen: string) =>
    `Load average ${one} · ${five} · ${fifteen}`,
  memory: "Memory",
  swap: "Swap",
  disks: "Disks",
  network: "Network",
  download: "Down",
  upload: "Up",
  sensors: "Sensors",
  temperature: "CPU temperature",
  battery: "Battery",
  charging: "charging",
  processes: "Top processes",
  processesUnavailable: "This system doesn't report processes here.",
  pid: "PID",
  name: "Name",
  usage: (used: string, total: string) => `${used} of ${total}`,
};
type Messages = {
  [K in keyof typeof english]: (typeof english)[K] extends string
    ? string
    : (typeof english)[K];
};
const portuguese: Messages = {
  hint: "Dados deste computador, lidos só enquanto este painel aparece.",
  learnMore: "Saiba mais",
  loading: "Medindo…",
  failed: "Não foi possível medir este computador. Ele tenta de novo sozinho.",
  unsupported: "O System Monitor funciona só no Linux.",
  unavailableText: "Indisponível",
  system: "Sistema",
  os: "Sistema operacional",
  kernel: "Kernel",
  arch: "Arquitetura",
  uptime: "Tempo ligado",
  cpu: "CPU",
  cores: (count) => (count === 1 ? "1 núcleo" : `${count} núcleos`),
  core: (index, percent) => `Núcleo ${index}: ${percent}`,
  load: (one, five, fifteen) => `Carga média ${one} · ${five} · ${fifteen}`,
  memory: "Memória",
  swap: "Swap",
  disks: "Discos",
  network: "Rede",
  download: "Recebido",
  upload: "Enviado",
  sensors: "Sensores",
  temperature: "Temperatura da CPU",
  battery: "Bateria",
  charging: "carregando",
  processes: "Principais processos",
  processesUnavailable: "Este sistema não informa os processos aqui.",
  pid: "PID",
  name: "Nome",
  usage: (used, total) => `${used} de ${total}`,
};
export type MonitorMessages = Messages;
export const monitorMessages = (language: SupportedLanguage): Messages =>
  language === "pt-BR" ? portuguese : english;
