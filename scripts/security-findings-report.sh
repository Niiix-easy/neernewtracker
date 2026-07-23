#!/usr/bin/env bash
# Gera relatório HTML a partir de docs/security/findings-report.md.
# Uso: ./scripts/security-findings-report.sh [output.html]
set -euo pipefail

SRC="docs/security/findings-report.md"
OUT="${1:-security-findings-report.html}"

if [ ! -f "$SRC" ]; then
  echo "::error::Arquivo $SRC não encontrado" >&2
  exit 1
fi

cat > "$OUT" <<'HTML'
<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8">
<title>Relatório de segurança — NerTracker</title>
<style>
  body { font-family: ui-sans-serif, system-ui, sans-serif; max-width: 960px; margin: 2rem auto; padding: 0 1rem; color: #111; }
  h1, h2, h3 { color: #0f172a; }
  code { background: #f1f5f9; padding: 0.1rem 0.35rem; border-radius: 4px; }
  pre { background: #0f172a; color: #e2e8f0; padding: 1rem; border-radius: 6px; overflow: auto; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .badge-fixed { background: #dcfce7; color: #166534; }
  .badge-ignored { background: #f1f5f9; color: #334155; }
  .badge-open { background: #fee2e2; color: #991b1b; }
  hr { border: 0; border-top: 1px solid #e5e7eb; margin: 2rem 0; }
</style>
</head><body>
HTML

# Conversão MD -> HTML rudimentar (sem depender de pandoc)
python3 - "$SRC" >> "$OUT" <<'PY'
import re, sys, html
src = open(sys.argv[1], "r", encoding="utf-8").read()
def esc(s): return html.escape(s)
out = []
for line in src.splitlines():
    if line.startswith("### "):
        out.append(f"<h3>{esc(line[4:])}</h3>")
    elif line.startswith("## "):
        out.append(f"<h2>{esc(line[3:])}</h2>")
    elif line.startswith("# "):
        out.append(f"<h1>{esc(line[2:])}</h1>")
    elif line.startswith("- **Status:**"):
        v = line.split("**Status:**", 1)[1].strip()
        cls = "badge-open"
        if v.startswith("fixed"): cls = "badge-fixed"
        elif v.startswith("ignored"): cls = "badge-ignored"
        out.append(f"<p><span class='badge {cls}'>{esc(v)}</span></p>")
    elif line.startswith("- "):
        out.append(f"<li>{esc(line[2:])}</li>")
    elif line.strip() == "":
        out.append("")
    else:
        out.append(f"<p>{esc(line)}</p>")
print("\n".join(out))
PY

echo "</body></html>" >> "$OUT"
echo "Wrote $OUT"
