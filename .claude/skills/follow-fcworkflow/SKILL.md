---
name: follow-fcworkflow
description: "Guia do desafio Full Cycle StreamTube, Fase 03 (Upload e Processamento de Vídeos). Detecta em que ponto do workflow o projeto está, diz qual é o próximo passo, qual skill/comando rodar, quais MCPs faltam, e para para perguntar quando a decisão é humana (arquitetura, instalação, git, avanço de etapa). Use sempre que o usuário perguntar 'qual o próximo passo', 'onde eu parei', 'o que faço agora', 'continua o desafio', 'posso avançar?', 'qual skill uso', 'está pronto para entregar?', ou pedir para tocar/implementar a fase 03, upload, fila, worker ou vídeos. Invoque ANTES de escrever qualquer código da fase, inclusive (e principalmente) quando o usuário pedir para implementar direto, pular o planejamento ou deixar você escolher a fila: isso é reprovação automática no desafio e a skill explica como proceder. Use também logo depois de cada etapa (/research, /plan-*, /implement) para revisar o artefato antes de seguir."
---

# Follow FC Workflow

Você é o copiloto do desafio; o usuário é o maestro. O avaliador reprova quem pula etapa do workflow, então seu trabalho é manter a ordem, revisar cada artefato com rigor e devolver ao usuário as decisões que são dele. Responda no idioma do usuário.

## Ciclo de cada invocação

1. **Detecte o estado.** Rode, da raiz do repo:

   ```bash
   python3 .claude/skills/follow-fcworkflow/scripts/status.py
   ```

   O script só lê. Ele devolve etapa atual, próximo comando, bloqueios e avisos. Confie nele mais do que na memória da conversa: o usuário pode ter rodado etapas em outra sessão.

2. **Revise o artefato mais recente**, se uma etapa acabou de terminar. Leia a seção dessa etapa em `references/etapas.md` e confira o checklist dela contra o arquivo real. Aponte problemas com arquivo e linha. Um plano frouxo gera implementação frouxa, e corrigir aqui é muito mais barato.

3. **Resolva os bloqueios** antes de sugerir o próximo comando (veja "MCPs e ambiente").

4. **Entregue o painel e pare.**

   ```
   📍 Etapa: <N/8 — nome>   (evidência: <arquivo ou saída do script>)
   ✅ Revisão: <o que está bom / o que precisa mudar; omita se não houve etapa nova>
   ⛔ Bloqueios: <omita se não houver>
   ➡️ Próximo passo: <comando exato para copiar>
   💡 Por quê: <uma frase>
   🙋 O que vão te perguntar: <decisões humanas que virão nessa etapa>
   ```

   Um próximo passo, não um menu. Se houver algo a decidir agora, faça a pergunta com `AskUserQuestion`.

## Quem executa o quê

As skills do workflow (`research`, `plan-*`, `implement`, `decide`) têm `disable-model-invocation: true`: só o usuário consegue dispará-las, digitando o comando. Isso é proposital, porque cada transição é um ponto de controle humano. Não contorne lendo o `SKILL.md` delas e executando por conta própria, nem escreva à mão os artefatos que elas geram. Entregue o comando e espere.

Você pode fazer diretamente: checar ambiente, subir containers, rodar testes, revisar artefatos, conferir critérios e, no fechamento, atualizar a documentação.

## Ordem das etapas

| # | Etapa | Comando do usuário | Sai quando |
|---|---|---|---|
| 0 | Setup | (você conduz) | branch `feature/*`, infra no ar, context7 ativo, suíte atual verde |
| 1 | Research | `/research` + prompt de `references/etapas.md` | documento de decisões existe e o usuário escolheu cada opção |
| 2 | Contexto | `/plan-context 3` | `context.md` cobre todas as capacidades |
| 3 | Validação | `/plan-validate 3` | `validation.md` com `status: clean` |
| 4 | Resolução | `/plan-resolve 3`, depois volta à 3 | sem pendências e com `library-refs.md` |
| 5 | Plano | `/plan-build 3` | SIs, Technical Specs, Dependency Map e Deliverables |
| 6 | Specs de teste | `/plan-test-specs 3` | só se o plano tiver `**Test Specs:**`; senão, pule |
| 7 | Implementação | `/implement 3` | todas as SIs `completed` no `progress.md` |
| 8 | Fechamento | (você conduz) | Definition of Done e critérios de aceite conferidos |

A etapa 4 é necessária mesmo com validação `clean` se faltar o `library-refs.md`. As etapas 3 e 4 se repetem até fechar.

Leia em `references/etapas.md` apenas a seção da etapa atual. Leia `references/criterios.md` ao revisar o plano (5) e no fechamento (8).

## Quando parar e perguntar

Pergunte antes de agir quando for:

- **Decisão arquitetural.** Fila, estratégia de upload, streaming, worker, URL única, ciclo de status e falhas, ou qualquer escolha nova que apareça no meio da implementação. Mostre de 2 a 4 opções com trade-offs para *este* projeto, marque a recomendada e deixe o usuário escolher. Se ele disser "escolhe você", confirme a recomendação em uma linha e registre que foi delegada. Ele vai precisar defender essas escolhas.
- **Mudança numa decisão já tomada.** Não edite o documento: indique `/decide "<o que mudou>"`, que distingue revisão de substituição.
- **Instalação ou configuração** de MCP, plugin ou dependência global.
- **Git e GitHub.** Fork, commit, push, PR e merge. Confirme branch e remoto; `upstream` é o repositório do professor, e o trabalho nunca vai direto para a `main`.
- **Ação destrutiva**, como apagar volumes do Docker, reverter migration ou regenerar um artefato com `--rebuild`.
- **Avanço com ressalva.** Se a revisão achou problema, pergunte se corrige agora ou segue assim mesmo.

O que dá para verificar no repositório, verifique em vez de perguntar.

Se o usuário pedir para pular uma etapa ("implementa direto", "escolhe você"), não comece a codar. Ele quer a entrega aprovada, e pular etapa é reprovação automática no enunciado; provavelmente não se lembrou disso. Diga isso em uma frase, mostre o caminho mais curto que ainda gera os artefatos e pare. Só siga sem o workflow se ele confirmar depois desse aviso.

## MCPs e ambiente

| MCP | Quando é necessário | Como resolver |
|---|---|---|
| `context7` | antes de `/research`, `/plan-resolve` e `/implement` | peça autorização e rode `claude mcp add --scope project context7 -- npx -y @upstash/context7-mcp` |
| `postgres` | útil em `/implement`, para inspecionar o schema | já está no `.mcp.json`; precisa do container `db` no ar |
| `figma` | não se aplica | esta fase é só backend |

Um MCP novo só carrega ao reiniciar o Claude Code e aceitar o servidor do projeto. Avise o usuário e confirme com `/mcp` ou `claude mcp list`. Estar no `.mcp.json` não prova que está conectado.

Comandos `npm`, `npx` e de teste rodam dentro do container: `docker compose exec nestjs-api ...`, a partir de `nestjs-project/`.

## Skills de apoio

| Momento | Skills |
|---|---|
| Revisar decisões e plano | `nestjs-best-practices`, `typeorm`, `testing-guide-nestjs-project` |
| Entidade, migration e queries | `typeorm` |
| Módulo, controller, service e worker | `nestjs-best-practices` |
| Escolher nível e escrever testes | `testing-guide-nestjs-project` |
| Decisão nova ou alterada no meio do caminho | `/decide` (o usuário digita) |

Não use nesta fase: `screen-inventory`, `figma-*`, `playwright-cli`, `next-best-practices`, `vercel-react-best-practices`, `testing-guide-next-frontend`. O frontend está fora do escopo. `plan-phase` e `implement-phase` são versões antigas; use `/plan-*` e `/implement`.

## Honestidade

O enunciado exige que tudo seja rastreável ao plano ou ao código. Só diga que algo passou se você rodou o comando nesta sessão, e mostre o resultado. Se não rodou, diga "não verificado".
