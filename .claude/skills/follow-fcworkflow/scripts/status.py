#!/usr/bin/env python3
"""Detecta (somente leitura) a etapa atual do workflow da Fase 03."""
import argparse
import json
import re
import subprocess
from datetime import datetime
from pathlib import Path

NN = 3
NAME = "phase-03-videos"
SPEC_SECTIONS = ["Data Model", "API Contracts", "Authorization Matrix", "Error Catalog", "Events/Messages"]


def run(cmd, cwd):
    try:
        p = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, timeout=20)
        return p.returncode, p.stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return 127, ""


def read(path):
    return path.read_text(encoding="utf-8") if path.is_file() else ""


def frontmatter(text):
    m = re.match(r"---\n(.*?)\n---", text, re.S)
    return m.group(1) if m else ""


def parse_time(raw):
    m = re.match(r"(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d:\d\d)(?:\.\d+)?\s*(Z|[+-]\d\d:?\d\d)?", raw)
    if not m:
        return None
    tz = (m.group(3) or "").replace("Z", "+0000").replace(":", "")
    stamp = f"{m.group(1)}T{m.group(2)}{tz}"
    return datetime.strptime(stamp, "%Y-%m-%dT%H:%M:%S%z" if tz else "%Y-%m-%dT%H:%M:%S").timestamp()


def stale_sources(root, text):
    out = []
    for path, raw in re.findall(r"^  ([^\s:][^:]*):\s*[\"']?(\d{4}-[^\"'\n]+)", frontmatter(text), re.M):
        recorded, src = parse_time(raw), root / path
        # why: os carimbos podem ser gravados sem fração de segundo
        if recorded and src.is_file() and src.stat().st_mtime > recorded + 1:
            out.append(path)
    return out


def find_decisions(root):
    docs = []
    for p in sorted((root / "docs/decisions").glob("technical-decisions-*.md")):
        fm = frontmatter(read(p))
        phases = re.search(r"^related_phases:\s*\[([^\]]*)\]", fm, re.M)
        nums = re.findall(r"\d+", phases.group(1)) if phases else []
        if re.search(r"^scope_type:\s*phase\s*$", fm, re.M) and str(NN) in nums:
            docs.append(p)
    return docs


def open_issues(text):
    return re.findall(r"- id:\s*(\S+)\s*\n\s+status:\s*open", frontmatter(text))


def pending_decisions(text):
    out = []
    for block in re.split(r"^(?=#{2,3} TD-\d+)", text, flags=re.M)[1:]:
        if "status: superseded-by" in block:
            continue
        m = re.search(r"^\*\*Decision:\*\*[ \t]*(.*)$", block, re.M)
        if not m or not m.group(1).strip() or "pending" in m.group(1).lower():
            out.append(re.match(r"#+ (TD-\d+)", block).group(1))
    return out


def detect_env(root):
    blocks, warns = [], []
    code, branch = run(["git", "branch", "--show-current"], root)
    if code != 0:
        blocks.append("Não é um repositório git.")
    elif not branch.startswith("feature/"):
        blocks.append(f"Branch atual é '{branch or 'detached'}'. Crie feature/{NAME} a partir da dev.")
    if code == 0:
        base = next((r for r in ("main", "upstream/main", "origin/main")
                     if run(["git", "rev-parse", "--verify", "-q", r], root)[0] == 0), None)
        if run(["git", "rev-parse", "--verify", "-q", "dev"], root)[0] != 0:
            blocks.append("Não existe branch dev local.")
        elif base and run(["git", "merge-base", "--is-ancestor", base, "dev"], root)[0] != 0:
            blocks.append(f"A dev não contém a {base}: atualize a dev antes de trabalhar na feature.")
        url = run(["git", "remote", "get-url", "origin"], root)[1]
        if not url or "devfullcycle/" in url:
            warns.append("O remoto 'origin' não aponta para um fork seu (necessário para entregar).")
        outside = [l for l in run(["git", "status", "--porcelain"], root)[1].splitlines()
                   if "nestjs-project/" not in l]
        if outside:
            warns.append(f"{len(outside)} alteração(ões) sem commit fora de nestjs-project/ (o /implement vai parar por isso).")
    try:
        servers = json.loads(read(root / ".mcp.json") or "{}").get("mcpServers", {})
    except json.JSONDecodeError:
        servers = {}
        warns.append(".mcp.json inválido.")
    if not any("context7" in s for s in servers) and run(["claude", "mcp", "get", "context7"], root)[0] != 0:
        blocks.append("MCP context7 não configurado.")
    api = root / "nestjs-project"
    if run(["docker", "info"], root)[0] != 0:
        blocks.append("Docker não está rodando.")
    else:
        up = run(["docker", "compose", "ps", "--services", "--status", "running"], api)[1].split()
        missing = [s for s in ("nestjs-api", "db") if s not in up]
        if missing:
            blocks.append("Containers parados: " + ", ".join(missing))
    if not (api / ".env").is_file():
        blocks.append("Falta nestjs-project/.env.")
    if not (api / "node_modules").is_dir():
        blocks.append("Dependências do backend não instaladas.")
    return branch, blocks, warns


def detect_stage(root):
    """Retorna (número, nome, comando, motivo, avisos)."""
    warns = []
    docs = find_decisions(root)
    expected = root / f"docs/decisions/technical-decisions-{NAME}.md"
    if not docs:
        if expected.is_file():
            return 1, "Research", None, f"{expected.name} existe, mas o frontmatter não tem scope_type: phase e related_phases: [{NN}]", warns
        return 1, "Research", "/research", "não há documento de decisões da fase", warns
    if len(docs) > 1:
        warns.append("Há mais de um documento de decisões da fase: " + ", ".join(d.name for d in docs))
    if expected not in docs:
        warns.append(f"O enunciado exige o nome {expected.name}; encontrado {docs[0].name}.")
    doc = expected if expected in docs else docs[0]
    pend = pending_decisions(read(doc))
    if pend:
        warns.append("Decisões pendentes (escolha humana): " + ", ".join(pend))

    folder = root / "docs/phases" / NAME
    others = [p.name for p in (root / "docs/phases").glob(f"phase-{NN:02d}-*") if p.is_dir() and p != folder]
    if others:
        warns.append(f"Pasta fora do nome exigido ({NAME}): " + ", ".join(others))

    plan_path = folder / f"{NAME}.md"
    plan, progress = read(plan_path), read(folder / "progress.md")
    partial = "<!-- SIs will be written in Phase B -->" in plan or "<!-- phase-a-complete -->" in plan
    context, validation = read(folder / "context.md"), read(folder / "validation.md")
    status = re.search(r"^status:\s*(\w+)", frontmatter(validation), re.M)
    clean = bool(status and status.group(1) == "clean")

    if not plan or partial:
        if not context:
            return 2, "Contexto", f"/plan-context {NN}", "falta context.md", warns
        old = stale_sources(root, context)
        if old:
            return 2, "Contexto", f"/plan-context {NN}", "context.md desatualizado em relação a " + ", ".join(old), warns
        if not validation:
            return 3, "Validação", f"/plan-validate {NN}", "falta validation.md", warns
        old = stale_sources(root, validation)
        if old:
            return 3, "Validação", f"/plan-validate {NN}", "validation.md desatualizado em relação a " + ", ".join(old), warns
        if not clean:
            issues = open_issues(validation)
            missing = [i for i in issues if i.startswith("MD-")]
            if missing:
                return 4, "Resolução", "/research", "decisões que não existem no documento: " + ", ".join(missing), warns
            if not issues:
                return 3, "Validação", f"/plan-validate {NN}", "status não é clean, mas não há pendência aberta", warns
            return 4, "Resolução", f"/plan-resolve {NN}", "pendências abertas: " + ", ".join(issues), warns
        libs = re.search(r"^\*\*Libraries:\*\*[ \t]*(?![—\-][ \t]*$)\S", read(doc), re.M)
        libs = libs or re.search(r"^\|.*\| decided \|.*\| [^—\s|]", context, re.M)
        if libs and not (folder / "library-refs.md").is_file():
            return 4, "Resolução", f"/plan-resolve {NN}", "validação clean, mas falta library-refs.md", warns
        why = "Technical Specs prontas: revise-as antes de retomar" if partial else "validação clean"
        return 5, "Plano", f"/plan-build {NN}", why, warns

    if not clean:
        warns.append("validation.md não está clean, mas o plano já existe (reprova no enunciado).")
    sis = list(dict.fromkeys(re.findall(r"^### (SI-[\w.]+)", plan, re.M)))
    gaps = [s for s in SPEC_SECTIONS if not re.search(rf"^### {re.escape(s)}", plan, re.M)]
    gaps += [s for s in ("Technical Specifications", "Dependency Map", "Deliverables")
             if not re.search(rf"^## {s}", plan, re.M)]
    if not sis:
        gaps.append("SIs")
    if gaps:
        return 5, "Plano", None, "plano incompleto, faltam: " + ", ".join(gaps) + ". Revise com o usuário", warns
    if re.search(r"^\*\*Test Specs:\*\* _pending", plan, re.M):
        return 6, "Specs de teste", f"/plan-test-specs {NN}", "o plano tem Test Specs pendentes", warns

    entries = dict(re.findall(r"^### (SI-[\w.]+)[^\n]*\n(?:(?!^### ).*\n)*?- \*\*Status:\*\* (\w+)", progress + "\n", re.M))
    left = [s for s in sis if entries.get(s) != "completed"]
    if left:
        return 7, "Implementação", f"/implement {NN}", f"{len(sis) - len(left)}/{len(sis)} SIs concluídas; próxima: {left[0]}", warns
    if not re.search(r"^\*\*Status:\*\* completed", progress, re.M):
        return 7, "Implementação", f"/implement {NN}", "SIs concluídas; falta a verificação final", warns
    return 8, "Fechamento", None, "todas as SIs concluídas: rode a Definition of Done e confira os critérios", warns


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--repo", default=".")
    ap.add_argument("--json", action="store_true")
    args = ap.parse_args()
    root = Path(args.repo).resolve()
    if not (root / "docs/project-plan.md").is_file():
        ap.error(f"{root} não parece ser a raiz do projeto (falta docs/project-plan.md)")
    branch, blocks, env_warns = detect_env(root)
    num, name, command, reason, warns = detect_stage(root)
    result = {"etapa": num, "nome": name, "proximo_comando": command, "motivo": reason,
              "branch": branch, "bloqueios": blocks, "avisos": warns + env_warns}
    if args.json:
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    print(f"Etapa {num}/8: {name}\nMotivo: {reason}\nPróximo comando: {command or '(sem comando: conduza com o usuário)'}")
    print(f"Branch: {branch}")
    for title, items in (("Bloqueios de ambiente (etapa 0)", blocks), ("Avisos", warns + env_warns)):
        print(f"{title}:" + ("" if items else " nenhum"))
        for item in items:
            print(f"  - {item}")


if __name__ == "__main__":
    main()
