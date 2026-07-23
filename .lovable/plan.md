## Objetivo
Melhorias em `/admin/audit-sensitive` (indicador de restauração, presets, export por streaming) e novos E2E de a11y do onboarding e de volume determinístico.

## 1. Indicador de restauração de estado (visual + aria-live)
- Em `src/routes/_authenticated/admin.audit-sensitive.tsx`:
  - Novo estado `restoring: boolean` iniciado como `true` quando a URL trouxer parâmetros não-default (qualquer entre `q`, `sort`, `dir`, `page`, `size`, `scope`, `bgScope`, `corr`, `sha`, `autoResume`, `cursor`, filtros).
  - `useEffect` inicial marca `restoring=false` após o primeiro sync `state→URL` (o timeout de 250ms já existente), sinalizando que a hidratação terminou.
  - Renderizar um banner `data-testid="audit-restoring-banner"` com `role="status"` e `aria-live="polite"` acima do `RateLimitBanner`, ex.: "Restaurando filtros, ordenação e paginação da URL…". Some após ~800ms mesmo se nada estiver pendente, para não vazar em telas limpas.

## 2. Presets de filtros/ordenação
- Novo módulo `src/lib/audit-sensitive-presets.ts`:
  - Tipo `AuditPreset = { id, name, createdAt, search: Partial<SearchSchema> }`.
  - `listPresets()`, `savePreset(name, search)`, `deletePreset(id)`, `getPreset(id)` — persistência em `localStorage` chave `neertracker.admin.sensitive.presets.v1`.
- Novo componente `src/components/admin/audit-preset-menu.tsx`:
  - Dropdown com "Salvar preset atual" (prompt) + lista de presets + "Excluir".
  - `data-testid="audit-preset-menu"`, itens `audit-preset-item-<id>`, botões `audit-preset-save`, `audit-preset-delete-<id>`.
  - Ao carregar preset: chama `navigate({ search: () => preset.search, replace: false })` — mantém persistência via query params (já implementada).
- Integrar no header, ao lado dos exports.

## 3. Export streaming/chunking em modo "todos filtrados"
- Novo helper `src/lib/export-streaming.ts`:
  - `streamJsonExport({ items, chunkSize=1000, buildEntry })` — usa `Blob` incrementais, `TextEncoder`, monta payload por chunks e junta com `new Blob(parts, { type: "application/json" })` para evitar segurar uma string única gigante na heap.
  - `PAYLOAD_HARD_LIMIT_BYTES = 50 * 1024 * 1024` (50MB). Se o `blob.size` ultrapassar, fallback: aciona `handleExportCsvBackground()` (background CSV com escopo `all`) e retorna `{ status: "fallback-to-bg" }`.
- `handleExportJson` em `admin.audit-sensitive.tsx`:
  - No escopo `all-filtered`, delegar para `streamJsonExport`. Toast informa se caiu no fallback ("Payload muito grande — export migrado para modo background CSV").
  - `page` continua no fluxo síncrono atual (rápido, sem chunking).
- **Compatibilidade com E2E de volume existente** (`admin-audit-large-volume-export.spec.ts`): o arquivo baixado continua sendo JSON válido com `total/exported/entries` — só a construção é chunked.

## 4. Novos E2E
- `e2e/onboarding-checklist-aria.spec.ts`:
  - Naveaga por teclado, verifica `aria-selected="true"` no chip atual e `false` nos demais após cada passo.
  - Confirma foco visível: injeta CSS-check via `expect(el).toBeFocused()` + captura `getComputedStyle` do `:focus-visible` para garantir `outline`/`box-shadow` não vazios.
- `e2e/admin-audit-restoring-banner.spec.ts`:
  - Acessa `/admin/audit-sensitive?q=foo&sort=action` — banner `audit-restoring-banner` fica visível brevemente com `role="status"`, e some após alguns ms.
  - Acessa a rota sem params — banner nunca aparece.
- `e2e/admin-audit-presets.spec.ts`:
  - Aplica filtros, salva preset "meu-preset", limpa filtros, carrega preset, valida que URL e inputs voltam ao estado salvo.
- `e2e/admin-audit-large-volume-export.spec.ts` (**atualizar**):
  - Semear com `correlation_id` determinístico por linha (ex.: `corr_<i>`).
  - Após export, escolher **10 amostras aleatórias com seed fixa** (`Math` substituído por PRNG de seed constante) do total; para cada uma, procurar a linha na tabela por `data-corr` e conferir que os campos `action/actorEmail/target/createdAt` batem com o objeto exportado.
  - Preserva o limite de tempo (< 45s) e o `total ≥ 5000`.

## Detalhes técnicos
- `restoring` é derivado de `search` no primeiro render: `useState(() => hasNonDefault(search))`, `useEffect(()=>setRestoring(false), [])` disparado no fim do primeiro tick.
- `streamJsonExport` monta cabeçalho `{"total":…,"exported":…,"correlationId":…,"entries":[` como primeiro chunk, cada entry como `JSON.stringify(entry)` separado por vírgula, e fecha com `]}`. Usa `Blob` para não concatenar strings enormes.
- Fallback do JSON: quando `entries.length * ~800 bytes` estimado excede o hard limit **ou** o blob final ultrapassa, chama `handleExportCsvBackground()` já existente e retorna toast informativo. Sem quebrar o E2E atual (5k entries × ~500B ≈ 2.5MB, muito abaixo do limite).
- Presets não gravam campos voláteis (`cursor`, `page`, `autoResume`) — só filtros + sort + scope, para serem estáveis entre reloads.
- Semente do PRNG do E2E de volume: função `mulberry32(seed)` inline no spec.

## Arquivos
- Edit: `src/routes/_authenticated/admin.audit-sensitive.tsx`
- New: `src/lib/audit-sensitive-presets.ts`, `src/components/admin/audit-preset-menu.tsx`, `src/lib/export-streaming.ts`
- New E2E: `e2e/onboarding-checklist-aria.spec.ts`, `e2e/admin-audit-restoring-banner.spec.ts`, `e2e/admin-audit-presets.spec.ts`
- Update E2E: `e2e/admin-audit-large-volume-export.spec.ts`
