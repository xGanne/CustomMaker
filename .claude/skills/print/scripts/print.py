"""Prints dos apps do CustomMaker: python print.py <config.json>. Formato no SKILL.md."""
import io
import json
import os
import random
import shutil
import socket
import subprocess
import sys
import tarfile
import tempfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

AQUI = Path(__file__).resolve().parent
RAIZ = AQUI.parents[3]
COPIA_WEB = RAIZ / "web" / ".print-antes"  # dentro de web/: usa o node_modules de lá
LIMITE_S = 100


def falhar(mensagem):
    sys.exit(f"ERRO: {mensagem}")


def gerar_amostras(pasta, total=24):
    """Imagens de exemplo sempre iguais: retrato, paisagem, alta e quadrada; uma com nome longo."""
    for i in range(total):
        sorte = random.Random(i)
        w, h = [(850, 1200), (1200, 850), (900, 1600), (1000, 1000)][i % 4]
        a, b = ([sorte.randint(30, 230) for _ in range(3)] for _ in range(2))
        imagem = Image.new("RGB", (w, h))
        d = ImageDraw.Draw(imagem)
        for y in range(h):
            d.line([(0, y), (w, y)], fill=tuple(int(a[k] + (b[k] - a[k]) * y / h) for k in range(3)))
        for _ in range(12):
            x, y, r = sorte.randint(0, w), sorte.randint(0, h), sorte.randint(30, 160)
            d.ellipse([x - r, y - r, x + r, y + r], fill=tuple(sorte.randint(40, 255) for _ in range(3)))
        cx, cy = w // 2, h // 3
        d.ellipse([cx - 140, cy - 160, cx + 140, cy + 160], fill=(255, 225, 205))
        for dx in (-80, 30):
            d.ellipse([cx + dx, cy - 20, cx + dx + 50, cy + 50], fill=(60, 80, 200))
        nome = f"{1000 + i}" + ("_nome_de_arquivo_bem_longo_para_testar_o_corte_do_texto" if i == 1 else "")
        imagem.save(pasta / f"{nome}.jpg", quality=88)


def extrair(ref, destino, caminho=None):
    """Arquivos da versão `ref`, sem tocar na pasta de trabalho nem no git."""
    comando = ["git", "-C", str(RAIZ), "archive", ref] + ([caminho] if caminho else [])
    feito = subprocess.run(comando, capture_output=True)
    if feito.returncode:
        falhar(f"não achei a versão {ref}: {feito.stderr.decode(errors='replace').strip()}")
    with tarfile.open(fileobj=io.BytesIO(feito.stdout)) as pacote:
        pacote.extractall(destino, filter="data")


def porta_livre():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def fotografar(config, base, amostras, saida, temp):
    saida.mkdir(parents=True)
    dados = {**config, "base": str(base), "amostras": str(amostras), "saida": str(saida),
             "temp": str(temp), "portas": [porta_livre(), porta_livre()]}
    arquivo = temp / f"{saida.name}.json"
    arquivo.write_text(json.dumps(dados, ensure_ascii=False), encoding="utf-8")
    if config["app"] == "desktop":
        comando = [sys.executable, str(AQUI / "desktop.py"), str(arquivo)]
    else:
        comando = ["node", str(AQUI / "mobile.mjs"), str(arquivo)]
    ambiente = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONDONTWRITEBYTECODE": "1"}
    try:
        feito = subprocess.run(comando, cwd=base, env=ambiente, timeout=LIMITE_S)
    except subprocess.TimeoutExpired:
        falhar(f"o app não terminou em {LIMITE_S} s ({saida.name}).")
    if feito.returncode:
        falhar(f"o roteiro falhou em '{saida.name}' (mensagem acima).")


def juntar(antes, depois, destino):
    lados = [("Antes", Image.open(antes).convert("RGB")), ("Depois", Image.open(depois).convert("RGB"))]
    largura = sum(im.width for _, im in lados) + 60
    folha = Image.new("RGB", (largura, max(im.height for _, im in lados) + 70), "white")
    d = ImageDraw.Draw(folha)
    fonte = ImageFont.load_default(26)
    x = 20
    for rotulo, imagem in lados:
        d.text((x, 12), rotulo, fill="#1e293b", font=fonte)
        folha.paste(imagem, (x, 50))
        x += imagem.width + 20
    folha.save(destino)


def main():
    if len(sys.argv) != 2:
        falhar("uso: python print.py <config.json>")
    config = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    if config.get("app") not in ("desktop", "mobile"):
        falhar('"app" é "desktop" ou "mobile".')
    if not config.get("nome") or not config.get("prints"):
        falhar('faltam "nome" e "prints".')
    destino = RAIZ / ".prints"
    destino.mkdir(exist_ok=True)
    mobile = config["app"] == "mobile"
    with tempfile.TemporaryDirectory(prefix="custommaker_print_", ignore_cleanup_errors=True) as pasta:
        temp = Path(pasta)
        amostras = Path(config["amostras"]) if config.get("amostras") else temp / "amostras"
        if not config.get("amostras"):
            amostras.mkdir()
            gerar_amostras(amostras)
        try:
            versoes = [("depois", RAIZ / "web" if mobile else RAIZ)]
            if config.get("antes"):
                if mobile:
                    shutil.rmtree(COPIA_WEB, ignore_errors=True)
                    extrair(config["antes"], COPIA_WEB, "web")
                    versoes.append(("antes", COPIA_WEB / "web"))
                else:
                    extrair(config["antes"], temp / "versao_antes")
                    versoes.append(("antes", temp / "versao_antes"))
            # as duas versões ao mesmo tempo: cada uma tem dados e portas próprios
            with ThreadPoolExecutor(2) as pool:
                list(pool.map(lambda v: fotografar(config, v[1], amostras, temp / v[0], temp), versoes))
        finally:
            shutil.rmtree(COPIA_WEB, ignore_errors=True)
        for item in config["prints"]:
            final = destino / f"{config['nome']}-{item['nome']}.png"
            novo = temp / "depois" / f"{item['nome']}.png"
            if config.get("antes"):
                juntar(temp / "antes" / novo.name, novo, final)
            else:
                shutil.copyfile(novo, final)
            print(f"OK {final}")


if __name__ == "__main__":
    main()
