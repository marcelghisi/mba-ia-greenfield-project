# Critérios de aceite da Fase 03

Resumo do enunciado do desafio. Todos são obrigatórios.

## Decisões e planejamento
- [ ] `docs/decisions/technical-decisions-phase-03-videos.md` com as decisões resolvidas e justificadas: fila, upload, streaming, processamento/thumbnail, ciclo de status (e URL única)
- [ ] `docs/phases/phase-03-videos/` com `context.md`, `validation.md` (`status: clean`), `phase-03-videos.md`, `progress.md` e `library-refs.md`
- [ ] Plano com SIs `SI-03.x`, Technical Specifications (Data Model, API Contracts, Authorization Matrix, Error Catalog, Events/Messages), Dependency Map e Deliverables

## Feature
- [ ] Upload de até 10GB sem travar a API, com pré-cadastro como rascunho ao iniciar
- [ ] Processamento automático após o upload: duração, metadados e thumbnail
- [ ] URL única por vídeo, sem conflito
- [ ] Streaming sem download completo
- [ ] Download do vídeo
- [ ] Ciclo rascunho → processando → pronto/erro refletido no banco

## Infraestrutura e qualidade
- [ ] Storage, fila e worker sobem via `docker compose` junto com o backend
- [ ] Migration cria a tabela de vídeos; entidade ligada ao canal
- [ ] Testes nos níveis adequados, verdes (`npm test` e `npm run test:e2e`), sem simular o que a infra permite testar
- [ ] `npx tsc --noEmit` com código 0 e `npm run lint` sem erros
- [ ] Git Flow: trabalho em `feature/*` a partir de `dev`, sem commit direto na `main`

## Documentação e entrega
- [ ] `CLAUDE.md` com a seção de vídeos, coerente com o código
- [ ] Fork público do repositório base

## Reprova automática
- Implementar sem research, planejamento e seus artefatos
- Plano sem SIs ou sem Technical Specifications, ou validação que não fecha em `clean`
- Passar o arquivo de 10GB pela API
- Fila, worker ou storage que não sobem de verdade no Compose
- `tsc` com erro, lint quebrado ou suíte vermelha
- Commit direto na `main`
- `CLAUDE.md` inconsistente com o código

## Fora do escopo
Frontend, edição de vídeo, publicação, visibilidade, categorias, likes e comentários (Fases 04 a 07). Requisito sem origem no plano ou no enunciado não entra.
