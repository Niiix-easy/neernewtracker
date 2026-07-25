/**
 * Presets reutilizáveis de filtros (período + status) para a timeline de eventos PIX.
 * Persistidos em localStorage por usuário local (sem sync remoto).
 */

export type PixFilterPreset = {
  id: string;
  name: string;
  createdAt: number;
  from: string;                 // "YYYY-MM-DD" ou ""
  to: string;                   // "YYYY-MM-DD" ou ""
  statuses: string[];           // event_types selecionados
};

const KEY = "neertracker.pix.filter-presets.v1";
const MAX = 50;
const MAX_NAME = 60;

type Listener = () => void;
const listeners = new Set<Listener>();
function emit() { for (const l of listeners) l(); }
export function subscribePixFilterPresets(l: Listener): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

function read(): PixFilterPreset[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as PixFilterPreset[]) : [];
  } catch { return []; }
}
function write(list: PixFilterPreset[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX))); emit(); } catch { /* noop */ }
}

export function listPixFilterPresets(): PixFilterPreset[] {
  return read().sort((a, b) => b.createdAt - a.createdAt);
}

export function savePixFilterPreset(input: { name: string; from: string; to: string; statuses: string[] }): PixFilterPreset {
  const name = input.name.trim().slice(0, MAX_NAME);
  if (!name) throw new Error("Nome do preset é obrigatório");
  const list = read();
  if (list.length >= MAX) throw new Error(`Limite de ${MAX} presets atingido`);
  const p: PixFilterPreset = {
    id: `pxf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    name,
    createdAt: Date.now(),
    from: input.from || "",
    to: input.to || "",
    statuses: Array.from(new Set(input.statuses)).slice(0, 20),
  };
  list.push(p);
  write(list);
  return p;
}

export function deletePixFilterPreset(id: string): void {
  write(read().filter((p) => p.id !== id));
}

export function getPixFilterPreset(id: string): PixFilterPreset | null {
  return read().find((p) => p.id === id) ?? null;
}

export function renamePixFilterPreset(id: string, newName: string): PixFilterPreset {
  const name = newName.trim().slice(0, MAX_NAME);
  if (!name) throw new Error("Nome do preset é obrigatório");
  const list = read();
  const p = list.find((x) => x.id === id);
  if (!p) throw new Error("Preset não encontrado");
  p.name = name;
  write(list);
  return p;
}

export function duplicatePixFilterPreset(id: string, suffix = " (cópia)"): PixFilterPreset {
  const src = getPixFilterPreset(id);
  if (!src) throw new Error("Preset não encontrado");
  const baseName = `${src.name}${suffix}`.slice(0, MAX_NAME);
  return savePixFilterPreset({ name: baseName, from: src.from, to: src.to, statuses: src.statuses });
}
